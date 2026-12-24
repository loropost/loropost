import { test } from "node:test";
import assert from "node:assert/strict";
import { slots } from "../packages/core/cadence";
import { fill, parseFeed } from "../packages/core/feeds";
import { decodeBody, externalUrl, publicAddress } from "../packages/core/outgoing";
import { signature, summary } from "../packages/core/alerts";
import { answerComment, hideComment, readComments } from "../packages/providers/inbox";
import { mock, token } from "./provider-mocks";

const take = (cadence: Parameters<typeof slots>[0], after: string, count: number) =>
  Array.from(
    { length: count },
    (() => {
      const found = slots(cadence, new Date(after));
      return () => found.next().value?.toISOString();
    })(),
  );

test("queue slots follow local time through daylight saving and week intervals", () => {
  const madrid = { timezone: "Europe/Madrid", days: [6, 7], times: ["20:00", "07:30"] };
  // Clocks go forward on Sunday 28 March 2027.
  assert.deepEqual(take(madrid, "2027-03-27T07:00:00Z", 4), [
    "2027-03-27T19:00:00.000Z",
    "2027-03-28T05:30:00.000Z",
    "2027-03-28T18:00:00.000Z",
    "2027-04-03T05:30:00.000Z",
  ]);
  // A wall-clock time that does not exist moves forward instead of disappearing.
  assert.deepEqual(take({ ...madrid, times: ["02:30"] }, "2027-03-28T00:00:00Z", 1), [
    "2027-03-28T01:30:00.000Z",
  ]);
  // 02:30 and 03:30 become the same instant that night, so there is a single slot.
  assert.deepEqual(
    take({ ...madrid, days: [7], times: ["02:30", "03:30"] }, "2027-03-28T00:00:00Z", 2),
    ["2027-03-28T01:30:00.000Z", "2027-04-04T00:30:00.000Z"],
  );
  const fortnight = {
    timezone: "UTC",
    days: [1, 4],
    times: ["09:00"],
    everyWeeks: 2,
    anchor: "2026-12-31",
    until: "2027-01-28",
  };
  assert.deepEqual(take(fortnight, "2026-12-01T00:00:00Z", 5), [
    "2026-12-31T09:00:00.000Z",
    "2027-01-11T09:00:00.000Z",
    "2027-01-14T09:00:00.000Z",
    "2027-01-25T09:00:00.000Z",
    "2027-01-28T09:00:00.000Z",
  ]);
  assert.equal(slots(fortnight, new Date("2027-01-28T09:00:00Z")).next().done, true);
});

test("feeds are read as plain text in RSS, Atom and escaped HTML", () => {
  const rss =
    parseFeed(`<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title><link>https://blog.test.com</link>
    <item><title><![CDATA[Dormir & crecer]]></title><link>https://blog.test.com/a?x=1&amp;y=2</link><guid isPermaLink="false">id-1</guid>
      <description>&lt;p&gt;Un &lt;b&gt;resumen&lt;/b&gt; İ&amp;nbsp;corto&lt;/p&gt;</description></item>
    <item><title>Sin enlace válido</title><link>javascript:alert(1)</link></item>
    <item><description>Nothing to share</description></item></channel></rss>`);
  assert.equal(rss.length, 2);
  assert.equal(rss[0].title, "Dormir & crecer");
  assert.equal(rss[0].link, "https://blog.test.com/a?x=1&y=2");
  assert.equal(rss[0].summary, "Un resumen İ corto");
  assert.equal(rss[1].link, "");
  const [entry] =
    parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Hola</title>
    <link rel="self" href="https://x.test.com/self"/><link rel="alternate" href="https://x.test.com/post"/><id>urn:1</id>
    <summary>Texto</summary></entry></feed>`);
  assert.equal(entry.link, "https://x.test.com/post");
  // Values from the feed are never read as another placeholder.
  const text = fill("{title} · {link}\n{summary}", { ...entry, title: "{link} $& {title}" });
  assert.equal(text, "{link} $& {title} · https://x.test.com/post\nTexto");
  assert.throws(() => parseFeed("<html><item></item></html>"), /invalid_feed/);
});

test("a repeated entry counts once and hostile feeds cannot hold the worker", () => {
  const repeated = parseFeed(
    `<rss><item><title>New</title><guid>1</guid></item><item><title>Old</title><guid>1</guid></item></rss>`,
  );
  assert.deepEqual(
    repeated.map((entry) => entry.title),
    ["New"],
  );
  const size = 3 * 1048576;
  for (const piece of [
    "<link/>",
    "<link>",
    "<link ",
    "<title",
    "<",
    "<item>",
    "<item><link>",
    "&#1;<a ",
  ]) {
    const start = performance.now();
    parseFeed("<rss><item>" + piece.repeat(size / piece.length));
    const spent = performance.now() - start;
    assert(spent < 3000, `${piece} took ${Math.round(spent)} ms`);
  }
});

test("feed text keeps accents, whole characters and every known entry", () => {
  const latin = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><t>Sueño</t>', "latin1");
  assert.match(decodeBody(latin), /Sueño/);
  assert.match(decodeBody(Buffer.from("Sueño", "latin1"), "text/xml; charset=iso-8859-1"), /Sueño/);
  assert.equal(decodeBody(Buffer.from("Sueño"), "text/xml; charset=nonsense"), "Sueño");
  const [entry] = parseFeed(
    `<rss><item><title>a&#xD800;b &#128512;</title><description>${"x".repeat(599)}😀fin</description></item></rss>`,
  );
  assert.equal(entry.title, "a b 😀");
  assert.equal(fill("{summary}", entry), "x".repeat(599) + "…");
  assert(fill("😀".repeat(5000) + "a😀", entry).isWellFormed());
  const long = Array.from(
    { length: 150 },
    (_, index) => `<item><guid>${index}</guid><title>t</title></item>`,
  );
  assert.equal(parseFeed(`<rss>${long.join("")}</rss>`).length, 150);
});

test("outgoing requests only reach public HTTPS hosts", () => {
  for (const address of [
    "127.0.0.1",
    "10.2.3.4",
    "169.254.169.254",
    "172.20.0.1",
    "192.168.1.1",
    "100.100.0.1",
    "0.0.0.0",
    "::1",
    "::ffff:10.0.0.1",
    "fd00::1",
    "fe80::1",
    "64:ff9b::a00:1",
    "2002:a00:1::",
    "nonsense",
  ])
    assert.equal(publicAddress(address), false, address);
  for (const address of ["8.8.8.8", "2606:4700:4700::1111"]) assert(publicAddress(address), address);
  for (const url of [
    "http://hooks.test.com/a",
    "https://127.0.0.1/a",
    "https://[::1]/a",
    "https://0x7f000001/",
    "https://2130706433/",
    "https://user:pass@hooks.test.com/",
    "https://hooks.test.com:8443/",
    "https://localhost/",
    "https://db.railway.internal/",
    "https://printer.local/",
    "not a url",
  ])
    assert.throws(() => externalUrl(url), /invalid_url/, url);
  assert.equal(externalUrl("https://hooks.slack.com/services/T/B/x").hostname, "hooks.slack.com");
});

test("webhook signatures and summaries are stable", () => {
  assert.equal(
    signature("whsec_test", '{"a":1}', 1798000000),
    "t=1798000000,v1=ff089516731a07577782bd96e9dab5740b3f55aa9d43a4b69ee0d3a725bcad3c",
  );
  const alert = {
    id: "1",
    event: "account.expiring",
    code: null,
    createdAt: new Date(),
    brandId: "b",
    brand: "Siesta",
    accountId: "a",
    network: "instagram" as const,
    account: "@palm",
    postId: null,
    post: null,
    url: null,
    renewBy: new Date("2027-01-20T10:00:00Z"),
  };
  assert.equal(
    summary(alert, "es"),
    "[Siesta] El acceso caduca pronto. Reconéctala — instagram · @palm — 2027-01-20",
  );
});

test("comments keep threads, mark the account's own replies and never trust links", async () => {
  mock([
    {
      username: "palm",
      media: {
        data: [
          {
            id: "11",
            caption: "Reel",
            permalink: "https://evil.test.com/x",
            comments: {
              data: [
                {
                  id: "21",
                  text: "Hola",
                  username: "ada",
                  timestamp: "2026-12-20T10:00:00+0000",
                  like_count: 0,
                  hidden: false,
                  replies: {
                    data: [
                      {
                        id: "22",
                        text: "¡Gracias!",
                        username: "palm",
                        timestamp: "2026-12-20T11:00:00+0000",
                      },
                    ],
                  },
                },
              ],
            },
          },
          { id: "12" },
        ],
      },
    },
  ]);
  const ig = await readComments({ network: "instagram", remoteId: "1" }, token);
  assert.deepEqual(
    ig.map(({ id, parentId, own, likes, url }) => [id, parentId, own, likes, url]),
    [
      ["22", "21", true, null, null],
      ["21", null, false, 0, null],
    ],
  );
  const calls = mock([
    {
      data: [
        {
          id: "1_2",
          message: "Post",
          permalink_url: "https://www.facebook.com/1/posts/2",
          comments: {
            data: [
              { id: "2_3", message: "Hi", created_time: "2026-12-20T10:00:00+0000", from: { id: "1" } },
            ],
          },
        },
      ],
    },
  ]);
  const [fb] = await readComments({ network: "facebook", remoteId: "1" }, token);
  assert.equal(fb.own, true);
  assert.equal(fb.url, "https://www.facebook.com/1/posts/2");
  // Meta does not document this as a readable field, and an unknown field fails the whole call.
  assert(!calls[0].url.search.includes("is_hidden"));
});

test("replies and moderation use each network's own route", async () => {
  const calls = mock([
    { id: "31" },
    { id: "2_4" },
    { id: "Ugx.abc" },
    { success: true },
    { success: true },
    new Response(null, { status: 204 }),
    new Response("{}", { status: 403 }),
  ]);
  const account = (network: "instagram" | "facebook" | "youtube") => ({ network, remoteId: "1" });
  await answerComment(account("instagram"), token, "21", "Gracias");
  await answerComment(account("facebook"), token, "2_3", "Gracias");
  await answerComment(account("youtube"), token, "Ugx", "Gracias");
  assert(calls[0].url.pathname.endsWith("/21/replies"));
  assert(calls[1].url.pathname.endsWith("/2_3/comments"));
  assert.deepEqual(JSON.parse(String(calls[2].options.body)), {
    snippet: { parentId: "Ugx", textOriginal: "Gracias" },
  });
  await hideComment(account("instagram"), token, "21", true);
  await hideComment(account("facebook"), token, "2_3", false);
  assert.equal(String(calls[3].options.body), "hide=true");
  assert.equal(String(calls[4].options.body), "is_hidden=false");
  await hideComment(account("youtube"), token, "Ugx.abc", true);
  // Rejection cannot be undone on YouTube, so hiding only holds the comment for review.
  assert.equal(calls[5].url.searchParams.get("moderationStatus"), "heldForReview");
  await assert.rejects(hideComment(account("youtube"), token, "Ugx", true), /permission_denied/);
  await assert.rejects(answerComment(account("facebook"), token, "../me", "x"));
});
