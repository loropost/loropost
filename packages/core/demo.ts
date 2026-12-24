import { randomUUID, createHash } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import type { Brand, Network } from "../contracts/index";
import { type Db, first } from "../db/index";
import { type Actor, ensure, requireScope, demoEnabled } from "./security";
import { beginUpload, storage, bucket, removeObject } from "./storage";
import { saveDraft, schedule } from "./posts";
import { beginning, saveMetrics, savePublished, type Observation, type SyncAccount } from "./analytics";
import { postcards } from "./postcards";

const subjects = [
  ["Last light in the bay", "A walk along the shore as the last sailboat heads home."],
  ["A weekend in the mountains", "A two-day route around the lake, with a quiet place to camp."],
  ["The blue hour", "Three minutes between daylight and the first star."],
  ["Our favourite island trails", "Four short walks that start near the ferry dock."],
  ["Above the treeline", "What we packed for the climb and what we left behind."],
  ["A guide to stargazing", "Look south after sunset and let your eyes adjust."],
  ["Field notes from the coast", "How an early start changed the route."],
  ["The pocket travel kit", "Six things we keep in a day pack."],
  ["A morning on the water", "A view of the harbour from a fishing boat."],
  ["Finding the old lighthouse", "The shortcut at the end of the pier."],
  ["Lake country in a day", "Catch the early bus and hike back along the shore."],
  ["The sound of the tide", "A short recording from the beach, just before dawn."],
  ["Where the road ends", "A day trip to the smallest town on the island."],
  ["One camera, one trail", "Behind the scenes of our last photo walk."],
  ["The ferry home", "A few of our favourite moments from the crossing."],
  ["Seaside photo journal", "A week of portraits from the boardwalk."],
  ["Rain on the trail", "How to keep a notebook dry in a storm."],
  ["Under the southern sky", "A night hike with a local guide."],
  ["The island map", "Our latest travel guide is ready."],
  ["Reader postcards", "A selection from this month's travel letters."],
];
const names = ["sunset", "highlands", "dusk", "island", "alpine", "nightfall"];
const day = 86400000;
function history(n: number): Observation[] {
  const rows: Observation[] = [];
  for (let i = 0; i < 90; i++) {
    const period = new Date(Date.now() - (89 - i) * day).toISOString().slice(0, 10);
    const variation = Math.round(32 * Math.sin(i / 2 + n) + 16 * Math.cos(i * 1.1));
    for (const [metric, value] of [
      ["followers", Math.round(2854 + n * 384 + (i - 89) * 13 + variation)],
      ["views", Math.round(7760 + n * 1281 + i * 48 + variation * 64)],
      ["reach", Math.round(4544 + n * 1093 + i * 37 + variation * 37)],
      ["likes", Math.round(312 + n * 33 + i * 3 + variation * 4)],
    ] as const)
      rows.push({ period, metric, value });
  }
  return rows;
}
export async function fillExample(db: Db, actor: Actor, brand: Brand) {
  requireScope(actor, "admin");
  ensure(brand.simulated && demoEnabled(), "simulation_disabled", 403);
  const { workspaceId } = actor,
    brandId = brand.id;
  const accounts: SyncAccount[] = [];
  const samples: Observation[][] = [];
  const networks: Network[] = ["instagram", "facebook", "youtube", "tiktok"];
  for (const [i, network] of networks.entries()) {
    const id = randomUUID(),
      remoteId = "sample-" + randomUUID(),
      name = ["@palmatlas", "Palm Atlas", "Palm Atlas Films", "@palm.trails"][i];
    await db.query(
      `INSERT INTO social_accounts(id,workspace_id,brand_id,network,remote_id,name,created_at,last_synced_at,next_sync_at)
    VALUES($1,$2,$3,$4,$5,$6,clock_timestamp(),now(),now()+interval '6 hours')`,
      [id, workspaceId, brandId, network, remoteId, name],
    );
    accounts.push({
      id,
      network,
      workspaceId,
      brandId,
      remoteId,
      name,
      grantId: "",
      state: "active",
      simulated: true,
    });
    samples.push(history(i));
  }
  const mediaIds: string[] = [],
    keys: string[] = [];
  try {
    for (const [index, bytes] of (await postcards()).entries()) {
      const { mediaId } = await beginUpload(db, actor, {
        brandId,
        requestId: randomUUID(),
        name: names[index] + ".jpg",
        size: bytes.length,
        mime: "image/jpeg",
      });
      const key = `verified/${workspaceId}/${mediaId}/${randomUUID()}`;
      keys.push(key);
      await storage().send(
        new PutObjectCommand({
          Bucket: bucket(),
          Key: key,
          Body: bytes,
          ContentType: "image/jpeg",
          ContentLength: bytes.length,
        }),
        { abortSignal: AbortSignal.timeout(6000) },
      );
      await db.query(
        `UPDATE media_assets SET object_key=$2,preview_key=$2,status='ready',width=720,height=720,codec='mjpeg',sha256=$3,purge_incoming_at=NULL WHERE id=$1`,
        [mediaId, key, createHash("sha256").update(bytes).digest("hex")],
      );
      mediaIds.push(mediaId);
    }
    // Existing sample receipts are inserted as history. Only future examples reach the demo queue.
    for (const [index, [title, text]] of subjects.entries()) {
      const destinations = [
        [0, 1],
        [0, 2, 3],
        [0, 3],
        [0, 1, 2, 3],
        [0, 2],
        [0, 1, 3],
      ][index % 6];
      const content = {
        title,
        text,
        mediaIds: [mediaIds[index % 6]],
        targets: destinations.map((n) => ({ accountId: accounts[n].id })),
      };
      const { postId } = await saveDraft({ db, actor, brand }, content);
      if (index < 6) {
        const time = new Date(Date.now() + [2, 7, 26, 51, 80, 121][index] * 3600000);
        time.setUTCMinutes(index % 2 ? 30 : 0, 0, 0);
        await schedule(
          { db, actor, brand },
          { postId, revision: 1, at: time.toISOString(), timezone: brand.timezone },
        );
        continue;
      }
      if (index < 9) continue;
      const posted = new Date(Date.now() - ((index - 9) * 1.5 + 0.12) * day);
      await db.query(
        "UPDATE posts SET status='scheduled',scheduled_at=$2,created_at=$2,updated_at=$2 WHERE id=$1",
        [postId, posted],
      );
      await db.query(
        "INSERT INTO approvals(workspace_id,brand_id,post_id,revision,grant_id,scheduled_at,timezone,created_at) VALUES($1,$2,$3,1,$4,$5,$6,$5)",
        [workspaceId, brandId, postId, actor.grantId, posted, brand.timezone],
      );
      for (const n of destinations) {
        const failure = index === 9 && n === 1;
        const remoteId = randomUUID();
        const target = await first(
          db,
          `UPDATE post_targets SET state=$3,attempt=1,remote_id=$4,published_at=$5,error_code=$6,started_at=$7 WHERE post_id=$1 AND account_id=$2 RETURNING id`,
          [
            postId,
            accounts[n].id,
            failure ? "failed" : "published",
            failure ? null : remoteId,
            failure ? null : posted,
            failure ? "simulated_failure" : null,
            posted,
          ],
        );
        await db.query(
          `INSERT INTO delivery_attempts(id,target_id,operation,started_at,finished_at,outcome,error_code) VALUES(gen_random_uuid(),$1,'send',$2,$2,$3,$4)`,
          [target!.id, posted, failure ? "failed" : "published", failure ? "simulated_failure" : null],
        );
        if (failure) continue;
        await db.query(
          "INSERT INTO simulation_receipts(target_id,remote_id,created_at) VALUES($1,$2,$3)",
          [target!.id, remoteId, posted],
        );
        const views = 1360 + ((index * 4327 + n * 937) % 16460);
        for (const [metric, value] of Object.entries({
          views,
          likes: Math.floor(views / 13),
          comments: Math.floor(views / 100),
          shares: Math.floor(views / 55),
          ...(n === 0 ? { saves: Math.floor(views / 70) } : {}),
        })) {
          // Counters climb quickly at first and settle after a few days, as real posts do.
          const age = Math.floor((Date.now() - posted.getTime()) / day);
          for (let left = age; left >= 0; left--)
            samples[n].push({
              remoteId,
              metric,
              value: Math.round(
                (value * (1 - Math.exp(-(age - left + 0.7) / 2))) / (1 - Math.exp(-(age + 0.7) / 2)),
              ),
              period: new Date(Date.now() - left * day).toISOString().slice(0, 10),
              remoteTitle: title,
              format: "image",
            });
        }
      }
    }
    for (const [i, account] of accounts.entries()) {
      await saveMetrics(db, account, samples[i]);
      await savePublished(db, account, { samples: [], listedFrom: beginning });
    }
  } catch (error) {
    await Promise.allSettled(keys.map(removeObject));
    throw error;
  }
}
