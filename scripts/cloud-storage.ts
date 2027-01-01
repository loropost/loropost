import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { CopyObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { z } from "zod";
import { readBytes, discardBody } from "../packages/core/http-body";
import {
  bucket,
  readUrl,
  removeObject,
  signedUpload,
  storage,
  closeStorage,
} from "../packages/core/storage";
import { origin } from "../packages/core/security";
import { cloud } from "../packages/core/deployment";

// Exercise the same signer as the API. Never print object names, signed
// request URLs or provider exceptions. Only touch this run’s random objects.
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
  const verified = "health/" + randomUUID();
  const upload = await signedUpload(key, data.byteLength, "application/octet-stream");
  const req = async (url: string, options: RequestInit = {}, expected?: Buffer) => {
    const response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (expected) verify((await readBytes(response, expected.byteLength)).equals(expected));
    else await discardBody(response);
    return response;
  };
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
  const cleanup = [key];
  try {
    const sent = await req(upload.url, {
      method: "PUT",
      body: data,
      headers: { ...upload.headers, Origin: app },
    });
    verify(sent.ok && allowed(sent));
    stage = "private HEAD";
    const meta = await storage().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }), {
      abortSignal: AbortSignal.timeout(15000),
    });
    verify(meta.ContentLength === data.length && meta.ContentType === "application/octet-stream");
    stage = "signed GET";
    const url = await readUrl(key, 60);
    const get = await req(url, { headers: { Origin: app } }, data);
    verify(get.ok && allowed(get));
    stage = "range read";
    const range = await req(
      url,
      { headers: { Origin: app, Range: "bytes=7-12" } },
      data.subarray(7, 13),
    );
    verify(
      range.status === 206 && allowed(range) && range.headers.get("content-range") === "bytes 7-12/128",
    );
    // The browser can retry the same PUT while its signature is valid.
    // The worker verifies a separate, immutable copy of the exact bytes.
    stage = "private server-side copy";
    cleanup.push(verified);
    await storage().send(
      new CopyObjectCommand({
        Bucket: bucket(),
        Key: verified,
        CopySource: bucket() + "/" + key,
        ContentType: "application/octet-stream",
        MetadataDirective: "REPLACE",
        CacheControl: "private, no-store",
      }),
      { abortSignal: AbortSignal.timeout(15000) },
    );
    stage = "retry of the incoming PUT";
    const replacement = Buffer.from(data);
    replacement[0] ^= 1;
    const retried = await req(upload.url, {
      method: "PUT",
      body: replacement,
      headers: { ...upload.headers, Origin: app },
    });
    verify(retried.ok && allowed(retried));
    const incoming = await req(url, { headers: { Origin: app } }, replacement);
    verify(incoming.ok && allowed(incoming));
    stage = "verified copy contents and cache policy";
    const immutable = await req(await readUrl(verified, 60), { headers: { Origin: app } }, data);
    verify(
      immutable.ok &&
        allowed(immutable) &&
        immutable.headers.get("cache-control")?.includes("no-store"),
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
    const previous = stage;
    stage = "cleanup after " + previous;
    const results = await Promise.allSettled(
      cleanup.map(async (name) => {
        await removeObject(name);
        const gone = await req(await readUrl(name, 20));
        verify(gone.status === 404);
      }),
    );
    verify(results.every((result) => result.status === "fulfilled"));
    console.log("Temporary objects removed and verified.");
    stage = previous;
  }
  console.log(
    "Signed PUT and GET, HEAD, byte ranges, immutable copy, private access and CORS passed. 128 bytes per object.",
  );
}
run()
  .finally(closeStorage)
  .catch(() => {
    console.error("Storage check failed at " + stage);
    process.exitCode = 1;
  });
