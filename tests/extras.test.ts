import { test } from "node:test";
import assert from "node:assert/strict";
import { S3Client } from "@aws-sdk/client-s3";
import { mock, storedFile, task, token } from "./provider-mocks";
import { instagram, facebook, providerFailure } from "../packages/providers/meta";
import { publishYoutube } from "../packages/providers/youtube";
import { firstComment } from "../packages/providers/comments";
import { commentary, linkedin } from "../packages/providers/linkedin";
import { redeemLinkedIn, linkedinScopes } from "../packages/providers/linkedin-login";
import { collectNetwork } from "../packages/providers/metrics";
import { renewalDeadline } from "../packages/providers/tokens";
import { credentials, ProviderError, tokenResponse } from "../packages/providers/http";
import { effectiveContent } from "../packages/contracts/index";
import { missingPermission } from "../packages/core/security";
import type { Checkpoint } from "../packages/providers/contract";

const image = (id: string) => ({ id, mime: "image/jpeg", key: id, size: 900, durationMs: 0 });
const refused = (status: number, body: unknown = {}) => Response.json(body, { status });

test("a lost connection only repeats a send that has not reached a publishing step", () => {
  const lost = new ProviderError("network_error");
  const fresh = task("instagram");
  assert.deepEqual(providerFailure(lost, fresh), {
    state: "retry",
    reason: "network_error",
    waitSeconds: 30,
  });
  fresh.attempt = 3;
  const third = providerFailure(lost, fresh);
  assert(third.state === "retry");
  assert.equal(third.waitSeconds, 120);
  assert.notEqual(providerFailure(lost, fresh, true).state, "retry");
  for (const step of ["publishing", "reel_publishing", "uploading"])
    assert.notEqual(providerFailure(lost, task("instagram", { step })).state, "retry");
});

test("YouTube sets the cover only after processing, retries it and still reports the publication", async (t) => {
  const delivery = task("youtube", { step: "video", remoteId: "video" });
  delivery.content.coverId = "cover";
  delivery.media.push(image("cover"));
  storedFile(900);
  const status = (uploadStatus: string) => ({
    items: [
      {
        id: "video",
        snippet: { channelId: "account" },
        status: { uploadStatus, privacyStatus: "public" },
      },
    ],
  });
  const early = mock([status("uploaded")]);
  assert.equal((await publishYoutube(delivery, token)).state, "processing");
  assert.equal(early.length, 1);
  const calls = mock([status("processed"), {}]);
  assert.deepEqual(await publishYoutube(delivery, token), {
    state: "published",
    remoteId: "video",
    url: "https://www.youtube.com/watch?v=video",
  });
  assert(calls[1].url.pathname.endsWith("/thumbnails/set"));
  assert.equal(delivery.checkpoint?.cover, "set");
  // A second look never uploads the same cover again.
  mock([status("processed")]);
  assert.equal((await publishYoutube(delivery, token)).state, "published");

  delivery.checkpoint = { step: "video", remoteId: "video" };
  for (let attempt = 0; attempt < 2; attempt++) {
    mock([status("processed"), refused(403)]);
    const waiting = await publishYoutube(delivery, token);
    assert(waiting.state === "processing");
    delivery.checkpoint = waiting.checkpoint;
  }
  mock([status("processed"), refused(403)]);
  const receipt = await publishYoutube(delivery, token);
  assert(receipt.state === "published");
  assert.equal(receipt.warning, "thumbnail_failed");
  // A storage fault while reading the cover does not cast doubt on an uploaded video.
  delivery.checkpoint = { step: "video", remoteId: "video" };
  t.mock.method(S3Client.prototype, "send", async () => {
    throw new Error("storage offline");
  });
  mock([status("processed")]);
  assert.equal((await publishYoutube(delivery, token)).state, "processing");
});

test("YouTube sends tags, category, language and the subscriber choice with the upload", async () => {
  const delivery = task("youtube");
  Object.assign(delivery.content.targets[0], {
    tags: ["sueño bebé", "crianza"],
    category: "28",
    language: "es",
    notifySubscribers: false,
    madeForKids: false,
    synthetic: true,
  });
  const calls = mock([new Error("offline")]);
  await assert.rejects(publishYoutube(delivery, token), /network_error/);
  assert.equal(calls[0].url.searchParams.get("notifySubscribers"), "false");
  const { snippet, status } = JSON.parse(String(calls[0].options.body));
  assert.deepEqual(snippet.tags, ["sueño bebé", "crianza"]);
  assert.equal(snippet.categoryId, "28");
  assert.equal(snippet.defaultAudioLanguage, "es");
  assert.equal(status.containsSyntheticMedia, true);
});

test("reels carry their cover or chosen frame and a refused Facebook cover is only a warning", async () => {
  const framed = task("instagram");
  framed.content.targets[0].coverTimeMs = 2500;
  const calls = mock([{ id: "container" }]);
  await instagram(framed, token);
  assert.equal((calls[0].options.body as URLSearchParams).get("thumb_offset"), "2500");

  const complete = {
    status: { publishing_phase: { status: "complete", publish_status: "published" } },
  };
  const reel = task("facebook", { step: "reel_publishing", id: "video" });
  reel.content.coverId = "cover";
  reel.media.push(image("cover"));
  storedFile(900);
  const accepted = mock([complete, { success: true }]);
  const receipt = await facebook(reel, token);
  assert.deepEqual(receipt, {
    state: "published",
    remoteId: "video",
    url: "https://www.facebook.com/reel/video",
  });
  assert(accepted[1].url.pathname.endsWith("/video/thumbnails"));
  assert.equal((accepted[1].options.body as FormData).get("is_preferred"), "true");
  reel.checkpoint = { step: "reel_publishing", id: "video" };
  mock([complete, refused(400, { error: { code: 200 } })]);
  const uncovered = await facebook(reel, token);
  assert(uncovered.state === "published");
  assert.equal(uncovered.warning, "thumbnail_failed");
});

test("shared extras respect each network and an account can opt out", () => {
  const content = {
    title: "",
    text: "Hola",
    mediaIds: ["video"],
    coverId: "cover",
    firstComment: "Enlace",
    targets: [],
  };
  const read = (variant: object, network: Parameters<typeof effectiveContent>[2]) => {
    const { coverId, firstComment } = effectiveContent(
      content,
      { accountId: "a", ...variant },
      network,
    );
    return [coverId, firstComment];
  };
  assert.deepEqual(read({}, "youtube"), ["cover", "Enlace"]);
  assert.deepEqual(read({}, "tiktok"), [undefined, undefined]);
  assert.deepEqual(read({ firstComment: "" }, "facebook"), ["cover", ""]);
  assert.deepEqual(read({ mediaIds: ["other"] }, "instagram"), [undefined, "Enlace"]);
  assert.deepEqual(read({ coverId: "own", firstComment: "Propio" }, "instagram"), ["own", "Propio"]);
});

test("a first comment is sent once and never turns a live post into a failure", async () => {
  const receipt = { state: "published" as const, remoteId: "post", url: "https://example.invalid/" };
  const login = async () => token;
  const prepare = (network: Parameters<typeof task>[0], checkpoint?: Checkpoint) => {
    const delivery = task(network, checkpoint);
    delivery.content.firstComment = " Guía completa ";
    return delivery;
  };
  const ig = prepare("instagram");
  const calls = mock([{ id: "comment" }]);
  assert.deepEqual(await firstComment(ig, receipt, false, login), receipt);
  assert(calls[0].url.pathname.endsWith("/post/comments"));
  assert.equal((calls[0].options.body as URLSearchParams).get("message"), "Guía completa");
  assert.equal(ig.checkpoint?.step, "commenting");

  const youtube = prepare("youtube");
  const threads = mock([{ id: "Ugx" }]);
  await firstComment(youtube, receipt, false, login);
  assert.deepEqual(JSON.parse(String(threads[0].options.body)), {
    snippet: { videoId: "post", topLevelComment: { snippet: { textOriginal: "Guía completa" } } },
  });

  // The reply was lost, so the comment may exist. It must not be repeated.
  mock([new Error("reset")]);
  assert.deepEqual(await firstComment(prepare("facebook"), receipt, false, login), {
    ...receipt,
    warning: "comment_unconfirmed",
  });
  mock([refused(403, { error: { code: 10 } })]);
  assert.deepEqual(await firstComment(prepare("facebook"), receipt, false, login), {
    ...receipt,
    warning: "comment_permission",
  });

  // Graph reports a temporary fault without saying whether the comment was created.
  mock([refused(400, { error: { code: 2 } })]);
  const covered = { ...receipt, warning: "thumbnail_failed" };
  assert.deepEqual(await firstComment(prepare("facebook"), covered, false, login), {
    ...receipt,
    warning: "extras_failed",
  });

  // Explicit refusals are safe to repeat, up to a limit.
  let checkpoint: Checkpoint | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    mock([refused(400, { error: { code: 100 } })]);
    const waiting = await firstComment(prepare("instagram", checkpoint), receipt, false, login);
    assert(waiting.state === "processing");
    assert.equal(waiting.checkpoint.remoteId, "post");
    checkpoint = waiting.checkpoint;
  }
  mock([refused(400, { error: { code: 100 } })]);
  assert.deepEqual(await firstComment(prepare("instagram", checkpoint), receipt, false, login), {
    ...receipt,
    warning: "comment_failed",
  });

  // Reconciliation is read-only and an account without a comment stays untouched.
  const quiet = mock([]);
  assert.equal((await firstComment(prepare("instagram"), receipt, true, login)).state, "processing");
  assert.deepEqual(await firstComment(prepare("tiktok"), receipt, false, login), receipt);
  assert.equal(quiet.length, 0);
});

test("LinkedIn text escapes reserved characters and keeps hashtags", () => {
  assert.equal(
    commentary("Hola (mundo) #Ayudas2027 y #2 a_b https://x.com/p#top"),
    "Hola \\(mundo\\) {hashtag|\\#|Ayudas2027} y \\#2 a\\_b https://x.com/p\\#top",
  );
  assert.equal(commentary("#हिन्दी #cafe\u0301"), "{hashtag|\\#|हिन्दी} {hashtag|\\#|café}");
});

test("LinkedIn uploads every video part, waits for processing and posts once", async () => {
  const delivery = task("linkedin");
  delivery.remoteId = "organization-2414183";
  delivery.content.text = "Hola #Ayudas";
  delivery.content.coverId = "cover";
  delivery.media[0].size = 6000000;
  delivery.media.push(image("cover"));
  const ranges = storedFile(6000000);
  const upload = (name: string) => "https://www.linkedin.com/dms-uploads/" + name;
  const stored = (etag?: string) => new Response(null, { status: 200, headers: etag ? { etag } : {} });
  const calls = mock([
    {
      value: {
        video: "urn:li:video:C5",
        uploadToken: "",
        thumbnailUploadUrl: upload("thumb"),
        uploadInstructions: [
          { uploadUrl: upload("1"), firstByte: 0, lastByte: 4194303 },
          { uploadUrl: upload("2"), firstByte: 4194304, lastByte: 5999999 },
        ],
      },
    },
    stored('"part-1"'),
    stored("/ambry/part-2"),
    stored(),
    stored(),
  ]);
  delivery.media[1].size = 6000000;
  const waiting = await linkedin(delivery, token);
  assert(waiting.state === "processing");
  assert.deepEqual(ranges.slice(0, 2), ["bytes=0-4194303", "bytes=4194304-5999999"]);
  assert.equal(new Headers(calls[0].options.headers).get("linkedin-version"), "202611");
  assert.equal(new Headers(calls[1].options.headers).get("authorization"), null);
  assert.equal(new Headers(calls[3].options.headers).get("media-type-family"), "STILLIMAGE");
  assert.deepEqual(JSON.parse(String(calls[4].options.body)).finalizeUploadRequest, {
    video: "urn:li:video:C5",
    uploadToken: "",
    uploadedPartIds: ["part-1", "/ambry/part-2"],
  });
  delivery.checkpoint = waiting.checkpoint;
  mock([{ status: "PROCESSING" }]);
  assert.equal((await linkedin(delivery, token)).state, "processing");
  const posted = mock([
    { status: "AVAILABLE" },
    new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:ugcPost:71" } }),
  ]);
  assert.deepEqual(await linkedin(delivery, token), {
    state: "published",
    remoteId: "urn:li:ugcPost:71",
    url: "https://www.linkedin.com/feed/update/urn:li:ugcPost:71/",
  });
  const body = JSON.parse(String(posted[1].options.body));
  assert.equal(body.author, "urn:li:organization:2414183");
  assert.equal(body.commentary, "Hola {hashtag|\\#|Ayudas}");
  assert.deepEqual(body.content.media, { id: "urn:li:video:C5", title: "Title" });
  const quiet = mock([]);
  assert.equal((await linkedin(delivery, token)).state, "published");
  assert.equal(quiet.length, 0);
});

test("LinkedIn separates explicit refusals from lost replies and never repeats an unknown post", async () => {
  const text = () => {
    const delivery = task("linkedin");
    delivery.remoteId = "person-abc_1";
    delivery.content.mediaIds = [];
    return delivery;
  };
  mock([refused(422, { message: "Duplicate" })]);
  assert.deepEqual(await linkedin(text(), token), { state: "failed", reason: "provider_rejected" });
  mock([refused(403)]);
  assert.equal((await linkedin(text(), token)).state, "action_required");
  mock([refused(500)]);
  assert.equal((await linkedin(text(), token)).state, "uncertain");
  mock([refused(401)]);
  assert.deepEqual(await linkedin(text(), token), { state: "failed", reason: "reconnect" });
  const lost = text();
  mock([new Error("reset")]);
  await assert.rejects(linkedin(lost, token), /network_error/);
  assert.equal(lost.checkpoint?.step, "publishing");
  assert.notEqual(providerFailure(new ProviderError("network_error"), lost).state, "retry");
  const quiet = mock([]);
  assert.equal((await linkedin(lost, token)).state, "uncertain");
  assert.equal(quiet.length, 0);
  // Asked to slow down before creating anything. The same content can go out later.
  const limited = text();
  mock([new Response("{}", { status: 429, headers: { "retry-after": "60" } })]);
  const paused = await linkedin(limited, token);
  assert(paused.state === "processing");
  limited.checkpoint = paused.checkpoint;
  mock([new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:9" } })]);
  assert.equal((await linkedin(limited, token)).state, "published");
  // Upload addresses come from the network but must stay on its own host.
  const photo = text();
  photo.content.mediaIds = ["photo"];
  photo.media = [image("photo")];
  storedFile(900);
  mock([{ value: { uploadUrl: "https://example.invalid/dms-uploads/x", image: "urn:li:image:C4" } }]);
  await assert.rejects(linkedin(photo, token));
  // Unlike videos, images are refused without the token.
  const calls = mock([
    { value: { uploadUrl: "https://www.linkedin.com/dms-uploads/x", image: "urn:li:image:C4" } },
    new Response(null, { status: 201 }),
    new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:10" } }),
  ]);
  assert.equal((await linkedin(photo, token)).state, "published");
  assert.equal(new Headers(calls[1].options.headers).get("authorization"), "Bearer " + token);
});

test("LinkedIn sign-in lists the profile and administered Pages with their renewal date", async () => {
  const fields = { code: "code" };
  mock([
    { access_token: token, expires_in: 5184000, scope: "openid,profile,w_member_social" },
    { sub: "782bbtaQ", name: "Ada Prueba", picture: "https://media.licdn.com/photo" },
  ]);
  const [person] = await redeemLinkedIn(fields, linkedinScopes());
  assert.equal(person.id, "person-782bbtaQ");
  assert.equal(person.name, "Ada Prueba");
  const deadline = renewalDeadline("linkedin", person.auth);
  assert(deadline && Math.abs(deadline.getTime() - Date.now() - 5184000000) < 5000);
  mock([{ access_token: token, scope: "openid,profile" }]);
  await assert.rejects(redeemLinkedIn(fields, linkedinScopes()), /permission_denied/);

  process.env.LINKEDIN_PAGES = "true";
  const granted = linkedinScopes();
  const administered = {
    role: "ADMINISTRATOR",
    state: "APPROVED",
    organization: "urn:li:organization:2414183",
  };
  mock([
    { access_token: token, expires_in: 5184000, scope: granted.join(" ") },
    { id: "abc", localizedFirstName: "Ada", localizedLastName: "Prueba" },
    {
      elements: [
        administered,
        { ...administered, role: "ANALYST", organization: "urn:li:organization:7" },
      ],
    },
    { localizedName: "LoroTests", vanityName: "lorotests" },
  ]);
  const accounts = await redeemLinkedIn(fields, granted);
  // A Page that cannot be read does not hide the rest.
  mock([
    { access_token: token, expires_in: 5184000, scope: granted.join(" ") },
    { id: "abc", localizedFirstName: "Ada", localizedLastName: "Prueba" },
    { elements: [administered, { ...administered, organization: "urn:li:organization:8" }] },
    { localizedName: "LoroTests" },
    refused(404),
  ]);
  assert.deepEqual(
    (await redeemLinkedIn(fields, granted)).map(({ id }) => id),
    ["organization-2414183", "person-abc"],
  );
  delete process.env.LINKEDIN_PAGES;
  assert.deepEqual(
    accounts.map(({ id, name }) => [id, name]),
    [
      ["organization-2414183", "LoroTests"],
      ["person-abc", "Ada Prueba"],
    ],
  );
});

test("LinkedIn Pages report followers and post totals while profiles report nothing", async () => {
  const account = {
    id: "id",
    network: "linkedin" as const,
    remoteId: "person-abc",
    name: "Page",
    workspaceId: "w",
    brandId: "b",
    grantId: "g",
    simulated: false,
    state: "active",
  };
  const quiet = mock([]);
  assert.deepEqual((await collectNetwork(account, token, ["urn:li:share:1"])).samples, []);
  assert.equal(quiet.length, 0);
  const calls = mock([
    { localizedName: "LoroTests", vanityName: "lorotests" },
    { firstDegreeSize: 219 },
    {
      elements: [
        {
          share: "urn:li:share:1",
          totalShareStatistics: {
            impressionCount: 90,
            likeCount: 0,
            commentCount: 1,
            shareCount: 2,
            clickCount: 3,
          },
        },
      ],
    },
  ]);
  const result = await collectNetwork({ ...account, remoteId: "organization-24" }, token, [
    "urn:li:share:1",
  ]);
  assert(calls[2].url.search.endsWith("&shares=List(urn%3Ali%3Ashare%3A1)"));
  assert.deepEqual(
    result.samples.map((row) => [row.remoteId, row.metric, row.value]),
    [
      [undefined, "followers", 219],
      ["urn:li:share:1", "impressions", 90],
      ["urn:li:share:1", "likes", 0],
      ["urn:li:share:1", "comments", 1],
      ["urn:li:share:1", "shares", 2],
      ["urn:li:share:1", "clicks", 3],
    ],
  );
});

test("renewal limits follow the provider and disappear when access renews itself", () => {
  const read = (body: object, network: "youtube" | "tiktok") =>
    renewalDeadline(network, credentials(tokenResponse.parse({ access_token: token, ...body }), []));
  const week = read({ refresh_token: "r", refresh_token_expires_in: 604800 }, "youtube");
  assert(week && week.getTime() > Date.now() + 603000000);
  assert(read({ refresh_expires_in: 31536000 }, "tiktok"));
  assert.equal(read({ refresh_token: "r", expires_in: 3600 }, "youtube"), null);
});

test("a missing permission only asks to reconnect when the server requests it", (t) => {
  const { ENGAGEMENT_PROVIDERS, YOUTUBE_NATIVE_SCHEDULE } = process.env;
  t.after(() => {
    for (const [name, value] of Object.entries({ ENGAGEMENT_PROVIDERS, YOUTUBE_NATIVE_SCHEDULE }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  Object.assign(process.env, { ENGAGEMENT_PROVIDERS: "", YOUTUBE_NATIVE_SCHEDULE: "false" });
  assert.equal(missingPermission("instagram", "comment"), "comment_disabled");
  assert.equal(missingPermission("facebook", "cover"), "cover_disabled");
  assert.equal(missingPermission("youtube", "comment"), "comment_disabled");
  assert.equal(missingPermission("linkedin", "comment"), "comment_permission");
  // Native scheduling already asks for the YouTube permission that comments use.
  process.env.YOUTUBE_NATIVE_SCHEDULE = "true";
  assert.equal(missingPermission("youtube", "comment"), "comment_permission");
  process.env.ENGAGEMENT_PROVIDERS = "facebook";
  assert.equal(missingPermission("facebook", "cover"), "cover_permission");
  assert.equal(missingPermission("instagram", "comment"), "comment_disabled");
});

test("permission withdrawn while committing a publishing checkpoint prevents the next write", async () => {
  const post = task("facebook");
  post.media = [];
  post.content.mediaIds = [];
  const track = mock([{ id: "foreign" }, { id: "foreign", is_published: true }]);
  post.check = async () => {
    if (post.checkpoint?.step === "publishing") throw new Error("withdrawn");
  };
  await assert.rejects(facebook(post, token), /withdrawn/);
  assert.equal(track.length, 0);
});
test("the public receipt survives credential renewal and a revoked first comment stays unsent", async () => {
  const post = task("instagram", { step: "accepted", remoteId: "live" });
  post.content.firstComment = "first";
  const calls = mock([{ id: "comment" }]);
  let beforeLogin: string | undefined;
  post.check = async () => {
    if (post.checkpoint?.step === "commenting") throw new Error("withdrawn");
  };
  const receipt = await firstComment(
    post,
    { state: "published", remoteId: "live" },
    false,
    async () => {
      beforeLogin = post.checkpoint?.step;
      return token;
    },
  );
  assert.equal(beforeLogin, "comment_pending");
  assert.equal(calls.length, 0);
  assert.deepEqual(receipt, { state: "published", remoteId: "live", warning: "comment_failed" });
});
test("remote confirmation must refer to the same Facebook publication", async () => {
  const post = task("facebook", { step: "accepted", remoteId: "expected" });
  mock([{ id: "another", is_published: true }]);
  assert.equal((await facebook(post, token)).state, "uncertain");
});
test("a Facebook thumbnail is not uploaded after the approval expires while reading the file", async () => {
  const reel = task("facebook", { step: "reel_processing", id: "video" });
  reel.content.coverId = "cover";
  reel.media.push(image("cover"));
  const reads = storedFile(900);
  const requests = mock([
    { status: { publishing_phase: { status: "complete", publish_status: "published" } } },
    { success: true },
  ]);
  reel.check = async () => {
    if (reads.length) throw new Error("withdrawn");
  };
  const result = await facebook(reel, token);
  assert.equal(requests.length, 1);
  assert.ok(result.state === "published" && result.warning === "thumbnail_failed");
});
test("Instagram sends a first-frame selection of zero", async () => {
  const reel = task("instagram");
  reel.content.targets[0].coverTimeMs = 0;
  const calls = mock([{ id: "container" }]);
  await instagram(reel, token);
  assert.equal((calls[0].options.body as URLSearchParams).get("thumb_offset"), "0");
});
test("a malformed native publish time cannot confirm a YouTube reservation", async () => {
  const delivery = task("youtube", { step: "video", remoteId: "video" });
  delivery.nativeAt = new Date(Date.now() + 3600000);
  mock([
    {
      items: [
        {
          id: "video",
          snippet: { channelId: "account" },
          status: { uploadStatus: "processed", privacyStatus: "private", publishAt: "unconfirmed" },
        },
      ],
    },
  ]);
  assert.deepEqual(await publishYoutube(delivery, token), {
    state: "action_required",
    reason: "schedule_mismatch",
  });
});
