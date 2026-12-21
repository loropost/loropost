// Public browser assets must keep their license and attribution notices.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const names = [
  "@fontsource-variable/inter",
  "@fontsource-variable/manrope",
  "lucide-react",
  "react",
  "react-dom",
  "scheduler",
  "next",
  "styled-jsx",
  "@swc/helpers",
  "tslib",
  "@js-temporal/polyfill",
  "jsbi",
  "zod",
  "caniuse-lite",
];
const inventory = JSON.parse(
  execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
    encoding: "utf8",
    maxBuffer: 12_000_000,
  }),
);
const packages = Object.values(inventory).flat();
const root = realpathSync(resolve("node_modules")) + sep;
const sections = [
  "LoroPost web notices\n\nThird-party software and assets retain their own licenses.\nSee THIRD_PARTY.md and the lockfile for the release inventory.",
];
for (const name of names) {
  const found = packages.filter((row) => row.name === name);
  if (!found.length) throw Error("Missing package: " + name);
  for (const entry of found) {
    for (const path of entry.paths) {
      const directory = realpathSync(path);
      if (!directory.startsWith(root)) throw Error("Unexpected package root: " + name);
      const meta = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
      if (meta.name !== name) throw Error("Package metadata mismatch: " + name);
      const license = readdirSync(directory)
        .filter((file) => /^licen[cs]e(?:\.(?:txt|md))?$/i.test(file))
        .sort()[0];
      if (!license) throw Error("Review upstream license for " + name);
      const file = realpathSync(join(directory, license));
      if (!file.startsWith(directory + sep)) throw Error("Unexpected license path for " + name);
      const contents = readFileSync(file, "utf8")
        .replaceAll("\r\n", "\n")
        .replace(/[ \t]+$/gm, "")
        .trim();
      const title = name + "@" + meta.version + " · " + entry.license;
      sections.push(title + "\n" + "=".repeat(title.length) + "\n\n" + contents);
    }
  }
}
const output = sections.join("\n\n\n") + "\n";
const target = "apps/web/public/licenses.txt";
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== output) throw Error("Regenerate notices with pnpm run notices");
} else writeFileSync(target, output);
console.log("Verified notices for", sections.length - 1, "packages");
