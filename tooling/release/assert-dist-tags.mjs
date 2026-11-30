#!/usr/bin/env node
// The dist-tag assertion of a release (PM-0008, amendment 3): after
// release.yml publishes, npm must serve the release from the dist-tag it was
// published under, for each of the public packages (PM-0013; PM-0021).
//
//   node tooling/release/assert-dist-tags.mjs <version> <dist-tag>
//   node tooling/release/assert-dist-tags.mjs --audit
//
// - `<dist-tag>` (latest for a release, next for a prerelease) points at
//   <version>. The registry can take minutes to show a fresh publish (v0.74.1
//   and v0.74.2 both read the old `latest` for over two), so this asks again,
//   past npm's local cache (--prefer-online), for up to six minutes.
// - `latest` never points at a prerelease (a bare `npm install` would hand it
//   out). A prerelease release publishes under `next` and leaves `latest` as
//   it found it, so there this is a warning; a release to `latest` sets it,
//   and the first one corrects the June 0.2.8-canary.0 of plugin-sdk.
// - A `canary` dist-tag is left over from the canary lane the release workflow
//   replaced; the owner removes it (docs/development/npm-release-runbook.md). It
//   is reported, not failed, so the first release does not depend on that.
//
// --audit prints every package's dist-tags and checks only the `latest`
// rule (a package not on npm yet, as the two new names are before the first
// release, and the editor before its first, is reported, not failed). Read-only: it runs `npm view`, never
// anything that writes.

import { execFileSync } from "node:child_process";

import { PUBLIC_PACKAGES } from "./stage.mjs";

// Every public package: the four, and the platform packages of the native
// `paged` (PM-0021).
const PACKAGES = PUBLIC_PACKAGES.map((p) => p.name);
const args = process.argv.slice(2);
const audit = args.includes("--audit");
const [version, tag] = args.filter((a) => !a.startsWith("--"));
if (!audit && (!version || !tag)) {
  console.error(
    "usage: node tooling/release/assert-dist-tags.mjs <version> <dist-tag> | --audit",
  );
  process.exit(2);
}

const isPrerelease = (v) => typeof v === "string" && v.includes("-");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function distTags(name) {
  try {
    const out = execFileSync(
      "npm",
      ["view", name, "dist-tags", "--json", "--prefer-online"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
    return out ? JSON.parse(out) : {};
  } catch {
    return null; // not on npm (yet), or the registry did not answer
  }
}

const failures = [];
for (const name of PACKAGES) {
  let tags = distTags(name);
  if (!audit) {
    for (let i = 0; i < 36 && tags?.[tag] !== version; i++) {
      await sleep(10_000);
      tags = distTags(name);
    }
  }
  console.log(`${name}: ${JSON.stringify(tags)}`);
  if (tags === null) {
    if (!audit) failures.push(`${name}: npm does not answer for it`);
    continue;
  }
  if (!audit && tags[tag] !== version) {
    failures.push(
      `${name}: ${tag} is ${tags[tag] ?? "(absent)"}, expected ${version}`,
    );
  }
  if (isPrerelease(tags.latest)) {
    const msg = `${name}: latest is the prerelease ${tags.latest}; point it at a release (npm dist-tag add ${name}@<release> latest)`;
    // A prerelease publishes under `next` and leaves an older `latest` as it
    // found it, so that is reported; an audit, or a release to `latest`, fails.
    if (audit || tag === "latest") failures.push(msg);
    else console.log(`::warning::${msg}`);
  }
  if (tags.canary) {
    console.log(
      `::notice::${name} still has a canary dist-tag (${tags.canary}); remove it: npm dist-tag rm ${name} canary`,
    );
  }
}

if (failures.length) {
  for (const f of failures) console.error(`::error::dist-tags: ${f}`);
  process.exit(1);
}
console.log(
  audit
    ? "dist-tags audit OK"
    : `dist-tags OK — ${tag} is ${version} for all ${PACKAGES.length}`,
);
