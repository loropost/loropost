import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { z } from "zod";
import { bucket, readUrl, removeObject, signedUpload, storage } from "../packages/core/storage";
import { origin } from "../packages/core/security";
import { cloud } from "../packages/core/deployment";

// Exercise the same signer as the API. Never print object names, signed
// request URLs or provider exceptions. Delete only the object we just made.
let stage = "configuration";
function verify(condition: unknown): asserts condition {
  if (!condition) throw Error("check failed");
}
async function run() {
  verify(cloud() && process.argv.includes("--probe"));
  const app = origin();
  if (process.argv.includes("--railway-json")) {
    const credentials = z
      .object({
        accessKeyId: z.string().min(1),
        secretAccessKey: z.string().min(1),
        bucketName: z.string().min(1),
        endpoint: z.url(),
        region: z.string().min(1),
      })
      .parse(JSON.parse(readFileSync(0, "utf8")));
    Object.assign(process.env, {
      S3_ENDPOINT: credentials.endpoint,
      S3_BUCKET: credentials.bucketName,
      S3_REGION: credentials.region,
      S3_ACCESS_KEY: credentials.accessKeyId,
      S3_SECRET_KEY: credentials.secretAccessKey,
      S3_FORCE_PATH_STYLE: "false",
    });
    delete process.env.S3_PUBLIC_ENDPOINT;
  }
  const data = randomBytes(128);
  const key = "health/" + randomUUID();
  const upload = await signedUpload(key, data.byteLength, "application/octet-stream");
  const req = (url: string, options: RequestInit = {}) =>
    fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(15000) });
  const allowed = (r: Response) => r.headers.get("access-control-allow-origin") === app;
  stage = "CORS preflight for PUT";
  const pre = await req(upload.url, {
    method: "OPTIONS",
    headers: {
      Origin: app,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  verify(pre.ok && allowed(pre) && pre.headers.get("access-control-allow-methods")?.includes("PUT"));
  stage = "signed PUT";
  let written = false;
  try {
    const sent = await req(upload.url, {
      method: "PUT",
      body: data,
      headers: { ...upload.headers, Origin: app },
    });
    written = sent.ok;
    verify(sent.ok && allowed(sent));
    stage = "private HEAD";
    const meta = await storage().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }), {
      abortSignal: AbortSignal.timeout(15000),
    });
    verify(meta.ContentLength === data.length && meta.ContentType === "application/octet-stream");
    stage = "signed GET";
    const url = await readUrl(key, 60);
    const get = await req(url, { headers: { Origin: app } });
    verify(get.ok && allowed(get) && Buffer.from(await get.arrayBuffer()).equals(data));
    stage = "range read";
    const range = await req(url, { headers: { Origin: app, Range: "bytes=7-12" } });
    verify(
      range.status === 206 &&
        allowed(range) &&
        Buffer.from(await range.arrayBuffer()).equals(data.subarray(7, 13)),
    );
    stage = "anonymous read must be denied";
    const unsigned = new URL(url);
    unsigned.search = "";
    const denied = await req(unsigned.href);
    verify([401, 403, 404].includes(denied.status));
    stage = "CORS isolation";
    const foreign = await req(upload.url, {
      method: "OPTIONS",
      headers: {
        Origin: "https://other.invalid",
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    verify(
      !foreign.ok ||
        !["*", "https://other.invalid"].includes(
          foreign.headers.get("access-control-allow-origin") ?? "",
        ),
    );
  } finally {
    if (written) {
      const previous = stage;
      stage = "cleanup";
      await removeObject(key);
      const gone = await req(await readUrl(key, 20));
      verify(gone.status === 404);
      console.log("The temporary object was removed.");
      stage = previous;
    }
  }
  console.log("Signed PUT and GET, HEAD, byte ranges, private access and CORS passed. 128 bytes.");
}
run().catch(() => {
  console.error("Storage check failed at " + stage);
  process.exitCode = 1;
});
