import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copy } from "../apps/web/site/copy";

test("the source-available platform and the independent SDK keep separate licenses", () => {
  const read = (file: string) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
  for (const dir of [
    "",
    "apps/web/",
    "apps/worker/",
    "packages/contracts/",
    "packages/core/",
    "packages/db/",
    "packages/providers/",
  ]) {
    assert.equal(JSON.parse(read(dir + "package.json")).license, "Elastic-2.0", dir);
  }
  assert.match(read("LICENSE"), /^Elastic License 2\.0\n/);
  assert.equal(JSON.parse(read("clients/sdk/package.json")).license, "Apache-2.0");
  assert.match(read("clients/sdk/LICENSE"), /Apache License\s+Version 2\.0/);
  for (const page of [copy.en, copy.es]) {
    const faq = page.questions.flat().join(" ");
    assert.match(faq, /source-available/i);
    assert.match(faq, /Elastic License 2\.0/);
    assert.match(faq, /Apache-2\.0/);
  }
});
