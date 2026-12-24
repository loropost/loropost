import { test } from "node:test";
import assert from "node:assert/strict";
import { publicYouTubeOperator } from "../packages/core/public-site";
import { publicLink, operatorPolicy } from "../packages/core/policies";
import { renderPolicy } from "../apps/web/site/policies";

test("operator links use HTTPS and policy decisions are versioned", (t) => {
  const old = { ...process.env };
  t.after(() => {
    process.env = old;
  });
  for (const value of [
    "javascript:alert(1)",
    "data:,hello",
    "http://example.invalid",
    "https://u:password@example.invalid/terms",
    "https://example.invalid/privacy?secret=hidden",
    "/privacy",
  ])
    assert.equal(publicLink(value), undefined);
  Object.assign(process.env, {
    PRIVACY_URL: "https://studio.example.invalid/privacy",
    TERMS_URL: "https://studio.example.invalid/terms",
    POLICY_VERSION: "a",
    LIVE_PROVIDERS: "",
  });
  const first = operatorPolicy();
  assert.equal(first.privacy, "https://studio.example.invalid/privacy");
  assert.equal(first.fingerprint?.length, 64);
  process.env.POLICY_VERSION = "b";
  const next = operatorPolicy();
  assert.notEqual(next.fingerprint, first.fingerprint);
  process.env.LIVE_PROVIDERS = "youtube";
  assert.notEqual(operatorPolicy().fingerprint, next.fingerprint);
  process.env.PRIVACY_URL = "";
  assert.equal(operatorPolicy().fingerprint, undefined);
});

test("public pages describe comment access only for the networks that request it", () => {
  const render = (path: "/privacy" | "/es/privacy", comments: string[]) =>
    renderPolicy(path, new URL("https://example.org"), new URL("https://app.example.org"), {
      name: "Example",
      email: "a@example.org",
      tiktokInbox: false,
      instagram: true,
      facebook: true,
      comments,
    });
  const before = render("/privacy", []);
  assert(!before.includes("comment permission lets"));
  assert(before.includes("comment moderation and advertising"));
  assert(before.includes("follower lists or comment text"));
  const some = render("/privacy", ["instagram"]);
  assert(some.includes("The Instagram comment permission"));
  assert(!some.includes("comment moderation and advertising"));
  assert(!some.includes("The Facebook comment permission"));
  assert(some.includes("follower lists or comment text"));
  const all = render("/es/privacy", ["instagram", "facebook", "youtube"]);
  for (const network of ["Instagram", "Facebook", "YouTube"])
    assert(all.includes(`El permiso de comentarios de ${network}`), network);
  assert(!all.includes("ni el contenido de los comentarios"));
});

test("public YouTube pages require explicit self-hosting and a safe public contact", (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  Object.assign(process.env, {
    DEPLOYMENT_MODE: "self-hosted",
    PUBLIC_YOUTUBE_OPERATOR: "Example & Studio",
    PUBLIC_YOUTUBE_CONTACT: "test+contact@example.invalid",
    PUBLIC_TIKTOK_INBOX_POLICY: "false",
    PUBLIC_INSTAGRAM_POLICY: "false",
    PUBLIC_FACEBOOK_POLICY: "false",
    ENGAGEMENT_PROVIDERS: "",
  });
  assert.deepEqual(publicYouTubeOperator(), {
    name: "Example & Studio",
    email: "test+contact@example.invalid",
    tiktokInbox: false,
    instagram: false,
    facebook: false,
    comments: [],
  });
  process.env.PUBLIC_FACEBOOK_POLICY = "true";
  assert.equal(publicYouTubeOperator()?.facebook, true);
  assert.equal(publicYouTubeOperator()?.instagram, false);
  process.env.PUBLIC_INSTAGRAM_POLICY = "true";
  assert.equal(publicYouTubeOperator()?.instagram, true);
  assert.equal(publicYouTubeOperator()?.tiktokInbox, false);
  process.env.PUBLIC_TIKTOK_INBOX_POLICY = "true";
  assert.equal(publicYouTubeOperator()?.tiktokInbox, true);
  for (const mode of ["cloud", "", "self-hostedd"]) {
    process.env.DEPLOYMENT_MODE = mode;
    assert.equal(publicYouTubeOperator(), undefined);
  }
  process.env.DEPLOYMENT_MODE = "self-hosted";
  for (const name of ["", "\n", "<script>alert(1)</script>", "X".repeat(121)]) {
    process.env.PUBLIC_YOUTUBE_OPERATOR = name;
    assert.equal(publicYouTubeOperator(), undefined);
  }
  process.env.PUBLIC_YOUTUBE_OPERATOR = "Example";
  for (const value of [
    "",
    "a@b",
    "a@b.test?subject=private",
    'x@y.test" onclick="bad',
    "x@y.test\r\nBcc:spam@ab.test",
  ]) {
    process.env.PUBLIC_YOUTUBE_CONTACT = value;
    assert.equal(publicYouTubeOperator(), undefined);
  }
});
