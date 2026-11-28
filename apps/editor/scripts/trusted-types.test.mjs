#!/usr/bin/env node
// Unit test for the editor's Trusted Types policy (ADR 240):
// apps/canvas/src/boot/trusted-types.ts — the policy header, the script-URL
// rule of the default policy — plus the lock-step between the committed
// `public/_headers` and the module (the dev server sends the module's value),
// and the same lock-step for the resource policy
// (apps/canvas/src/boot/network-policy.ts): its one switch decides between
// report-only and enforced, and `_headers`, the build's rewrite and the dev
// server all follow it.
//
// Run: `bun test ./scripts/trusted-types.test.mjs`
//   (root script `bun run test:trusted-types`).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const canvas = resolve(here, "..", "apps", "canvas");
const {
  REPORT_PATH,
  TRUSTED_TYPES_POLICY,
  TRUSTED_TYPES_POLICY_NAMES,
  allowedScriptUrl,
  installDefaultPolicy,
} = await import(resolve(canvas, "src", "boot", "trusted-types.ts"));
const {
  CONNECT_SRC_FLOOR,
  CSP_REPORT_PATH,
  RESOURCE_POLICY_ENFORCED,
  RESOURCE_POLICY_HEADER,
  connectSrc,
  resourcePolicy,
  rewriteHeaders,
  rewriteHeadersResourcePolicy,
} = await import(resolve(canvas, "src", "boot", "network-policy.ts"));

/** The values of the site-wide block's lines sent under `header`. */
function policyLines(site, header) {
  const re = new RegExp(`^\\s*${header}:\\s*`);
  return site
    .split("\n")
    .filter((l) => re.test(l))
    .map((l) => l.replace(re, ""));
}

test("the policy requires Trusted Types for script and reports to the report route", () => {
  assert.equal(
    TRUSTED_TYPES_POLICY,
    `require-trusted-types-for 'script'; report-uri ${REPORT_PATH}`,
  );
  assert.equal(REPORT_PATH, "/api/csp-report");
});

test("public/_headers ships the module's policy, enforced, as a policy of its own", () => {
  const headers = readFileSync(resolve(canvas, "public", "_headers"), "utf8");
  // The site-wide block (`/*`); embed.html's own block follows it.
  const [site, embed = ""] = headers.split(/^\/embed\.html$/m);
  assert.match(embed, /Content-Security-Policy: frame-ancestors 'self'/);
  const policies = policyLines(site, "Content-Security-Policy");
  // The connect-src wall comes first (the build's rewrite replaces the
  // first line only), the Trusted Types policy is a line of its own. The
  // resource policy is a third enforced line only when its switch says so.
  assert.equal(
    policies.length,
    RESOURCE_POLICY_ENFORCED ? 3 : 2,
    "_headers ships the wall, Trusted Types, and the resource policy when it is enforced",
  );
  assert.match(policies[0], /^connect-src /);
  assert.equal(policies[1], TRUSTED_TYPES_POLICY);
  // Not report-only any more.
  assert.ok(
    !/Content-Security-Policy-Report-Only:.*trusted-types/.test(headers),
    "_headers still sends Trusted Types report-only",
  );
  // The report route is served by a Pages Function.
  readFileSync(resolve(canvas, "functions", "api", "csp-report.ts"), "utf8");
});

test("the resource policy: one switch, and _headers, the build and the dev server follow it", () => {
  assert.equal(
    RESOURCE_POLICY_HEADER,
    RESOURCE_POLICY_ENFORCED
      ? "Content-Security-Policy"
      : "Content-Security-Policy-Report-Only",
  );
  // One report route for both policies.
  assert.equal(CSP_REPORT_PATH, REPORT_PATH);

  // The committed _headers carries the module's value, once, under the
  // header the switch names, and under no other.
  const headers = readFileSync(resolve(canvas, "public", "_headers"), "utf8");
  const [site] = headers.split(/^\/embed\.html$/m);
  const enforced = policyLines(site, "Content-Security-Policy");
  const reportOnly = policyLines(site, "Content-Security-Policy-Report-Only");
  const floor = resourcePolicy();
  assert.deepEqual(
    RESOURCE_POLICY_ENFORCED ? enforced.slice(2) : reportOnly,
    [floor],
    "public/_headers must carry resourcePolicy() under RESOURCE_POLICY_HEADER",
  );
  assert.deepEqual(
    RESOURCE_POLICY_ENFORCED ? reportOnly : enforced.slice(2),
    [],
  );

  // It restates the wall, and reports to the report route.
  assert.ok(floor.includes(`; ${CONNECT_SRC_FLOOR}; `));
  assert.ok(floor.endsWith(`; report-uri ${REPORT_PATH}`));
  // No inline script outside the dev server's page.
  assert.doesNotMatch(floor, /script-src[^;]*'unsafe-inline'/);
  assert.match(
    resourcePolicy({ dev: true }),
    /script-src 'self' 'unsafe-inline' /,
  );

  // The build's rewrite: a no-op for a build with no data origins, and both
  // lines follow a build that admits one (enforced, the two intersect).
  assert.equal(rewriteHeaders(headers, CONNECT_SRC_FLOOR), headers);
  const connect = connectSrc(["https://data.example.com"]);
  const built = rewriteHeaders(headers, connect).split(/^\/embed\.html$/m)[0];
  assert.equal(policyLines(built, "Content-Security-Policy")[0], connect);
  assert.deepEqual(
    policyLines(built, RESOURCE_POLICY_HEADER).filter((p) =>
      p.startsWith("default-src "),
    ),
    [resourcePolicy({ connect })],
  );
  // The rewrite sets the header name too, whichever one the file had.
  for (const name of [
    "Content-Security-Policy",
    "Content-Security-Policy-Report-Only",
  ]) {
    assert.equal(
      rewriteHeadersResourcePolicy(`/*\n  ${name}: default-src 'none'\n`),
      `/*\n  ${RESOURCE_POLICY_HEADER}: ${floor}\n`,
    );
  }
  assert.throws(
    () => rewriteHeadersResourcePolicy("/*\n  X-Other: 1\n"),
    /no resource policy/,
  );

  // vite.config.ts takes the header, the value and the rewrite from the
  // module, and spells no resource policy of its own.
  const vite = readFileSync(resolve(canvas, "vite.config.ts"), "utf8");
  for (const name of [
    "RESOURCE_POLICY_ENFORCED",
    "RESOURCE_POLICY_HEADER",
    "resourcePolicy(",
    "rewriteHeaders(",
  ])
    assert.ok(vite.includes(name), `vite.config.ts uses ${name}`);
  assert.doesNotMatch(vite, /default-src '|Report-Only/);

  // oauth-callback.html runs no inline script (script-src admits none).
  const callback = readFileSync(
    resolve(canvas, "public", "oauth-callback.html"),
    "utf8",
  );
  assert.doesNotMatch(callback, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.match(callback, /<script src="oauth-callback\.js"><\/script>/);
  readFileSync(resolve(canvas, "public", "oauth-callback.js"), "utf8");
});

test("the default policy admits the editor's own script URLs only", () => {
  const base = "https://play.paged.media/";
  for (const ok of [
    "/assets/worker-abc.js",
    "https://play.paged.media/assets/worker.js",
    "https://modules.paged.media/duckdb/1.29/duckdb-browser-eh.worker.js",
    "blob:https://play.paged.media/5f0c8f7e-0000-0000-0000-000000000000",
  ]) {
    assert.equal(allowedScriptUrl(ok, base), true, ok);
  }
  for (const bad of [
    "https://evil.example/x.js",
    "blob:https://evil.example/5f0c",
    "data:text/javascript,alert(1)",
    "javascript:alert(1)",
  ]) {
    assert.equal(allowedScriptUrl(bad, base), false, bad);
  }
});

/** Run `fn` with `globalThis.trustedTypes` set to `tt`. */
function withTrustedTypes(tt, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "trustedTypes");
  globalThis.trustedTypes = tt;
  try {
    fn();
  } finally {
    if (had) Object.defineProperty(globalThis, "trustedTypes", had);
    else delete globalThis.trustedTypes;
  }
}

test("the default policy is installed once per page, and a host's stays (E1)", () => {
  const created = [];
  const tt = {
    defaultPolicy: undefined,
    createPolicy(name, rules) {
      created.push(name);
      this.defaultPolicy = rules;
      return rules;
    },
  };
  withTrustedTypes(tt, () => {
    installDefaultPolicy(() => false);
    installDefaultPolicy(() => false); // a second editor on the page
  });
  assert.deepEqual(created, ["default"]);

  const host = { defaultPolicy: {}, createPolicy: () => assert.fail() };
  withTrustedTypes(host, () => installDefaultPolicy(() => false));
});

test("a host that does not allow the default policy does not stop the mount", () => {
  const warn = console.warn;
  let warned = 0;
  console.warn = () => void warned++;
  try {
    withTrustedTypes(
      {
        createPolicy() {
          throw new TypeError("Policy default disallowed.");
        },
      },
      () => installDefaultPolicy(() => false),
    );
  } finally {
    console.warn = warn;
  }
  assert.equal(warned, 1);
});

test("the policy names a host must allow are the ones the editor creates", () => {
  const sources = [
    "packages/ui/src/code/CodeEditor.tsx",
    "packages/shell/src/icons/plugin-glyph.tsx",
    "packages/shell/src/demo/runner.ts",
    "../../modules/sheet/packages/sheet-bundle/src/panels/grid-panel.tsx",
    "../../modules/web/packages/web-bundle/src/panels/web-source-panel.tsx",
  ]
    .map((p) => readFileSync(resolve(here, "..", p), "utf8"))
    .join("\n");
  for (const name of TRUSTED_TYPES_POLICY_NAMES.filter((n) => n !== "default"))
    assert.ok(sources.includes(`"${name}"`), name);
});
