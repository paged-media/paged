/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, test } from "bun:test";

import { headersFor, parseHeaders } from "../src/headers.ts";
import { MIME, route } from "../src/serve.ts";

// The editor's committed _headers: the build copies it to dist/ and rewrites
// its connect-src, so what holds for this file holds for the served one.
const EDITOR_HEADERS = join(
  import.meta.dir,
  "../../editor/apps/canvas/public/_headers",
);
const rules = parseHeaders(readFileSync(EDITOR_HEADERS, "utf8"));

function header(list: [string, string][], name: string): string[] {
  return list
    .filter(([n]) => n.toLowerCase() === name.toLowerCase())
    .map(([, v]) => v);
}

describe("the editor's _headers", () => {
  const all = headersFor(rules, "/index.html");

  test("isolate the page: COOP same-origin and a COEP SharedArrayBuffer accepts", () => {
    expect(header(all, "Cross-Origin-Opener-Policy")).toEqual(["same-origin"]);
    expect(["credentialless", "require-corp"]).toContain(
      header(all, "Cross-Origin-Embedder-Policy")[0],
    );
  });

  test("carry the network wall, Trusted Types and the resource policy", () => {
    const csp = header(all, "Content-Security-Policy");
    expect(csp.some((v) => v.startsWith("connect-src 'self'"))).toBe(true);
    expect(
      csp.some((v) => v.includes("require-trusted-types-for 'script'")),
    ).toBe(true);
    expect(csp.some((v) => v.startsWith("default-src 'self'"))).toBe(true);
  });

  test("give embed.html its frame-ancestors on top of the global policy", () => {
    const embed = header(
      headersFor(rules, "/embed.html"),
      "Content-Security-Policy",
    );
    expect(embed).toContain("frame-ancestors 'self'");
    expect(
      header(headersFor(rules, "/index.html"), "Content-Security-Policy"),
    ).not.toContain("frame-ancestors 'self'");
  });
});

describe("parseHeaders", () => {
  test("reads paths, indented headers and comments", () => {
    const parsed = parseHeaders(
      "# a comment\n/*\n  A: 1\n  # inside\n  B: x: y\n\n/one.html\n  C: 2\n",
    );
    expect(parsed).toEqual([
      {
        pattern: "/*",
        headers: [
          ["A", "1"],
          ["B", "x: y"],
        ],
      },
      { pattern: "/one.html", headers: [["C", "2"]] },
    ]);
  });

  test("refuses a header outside a path", () => {
    expect(() => parseHeaders("  A: 1\n")).toThrow();
  });
});

describe("route", () => {
  const root = resolve("/editor-dist");
  const files = new Set(
    [
      "index.html",
      "assets/main.js",
      "assets/x.wasm",
      "assets/w.worker-1.ts",
      "_headers",
    ].map((f) => join(root, f)),
  );
  const isFile = (p: string) => files.has(p);
  const go = (url: string) => route(url, root, rules, isFile);

  test("serves / as index.html with the editor's headers", () => {
    const r = go("app://paged/");
    expect(r.kind).toBe("file");
    if (r.kind !== "file") return;
    expect(r.file).toBe(join(root, "index.html"));
    expect(header(r.headers, "Cross-Origin-Opener-Policy")).toEqual([
      "same-origin",
    ]);
    expect(header(r.headers, "Content-Type")).toEqual([
      "text/html; charset=utf-8",
    ]);
  });

  test("serves wasm as application/wasm and the .ts worker as JavaScript, ignoring the query", () => {
    const wasm = go("app://paged/assets/x.wasm?v=1");
    expect(
      wasm.kind === "file" && header(wasm.headers, "Content-Type"),
    ).toEqual(["application/wasm"]);
    const worker = go("app://paged/assets/w.worker-1.ts");
    expect(
      worker.kind === "file" && header(worker.headers, "Content-Type"),
    ).toEqual(["text/javascript; charset=utf-8"]);
  });

  test("answers a missing file 404, never index.html", () => {
    expect(go("app://paged/nowhere")).toMatchObject({
      kind: "empty",
      status: 404,
    });
    expect(go("app://paged/assets/")).toMatchObject({
      kind: "empty",
      status: 404,
    });
  });

  test("never leaves the build", () => {
    for (const url of [
      "app://paged/../etc/passwd",
      "app://paged/%2e%2e/%2e%2e/etc/passwd",
      "app://paged/assets/..%2f..%2fsecret",
      "app://paged/assets%5c..%5c..%5csecret",
      "app://paged/%00",
      "app://paged/%E0%A4%A",
    ]) {
      expect(go(url)).toMatchObject({ kind: "empty", status: 404 });
    }
  });

  test("does not serve the Pages configuration or another host", () => {
    expect(go("app://paged/_headers")).toMatchObject({ status: 404 });
    expect(go("app://other/index.html")).toMatchObject({ status: 404 });
  });

  test("answers the editor's endpoints the app has no backend for", () => {
    expect(go("app://paged/api/ai")).toMatchObject({ status: 503 });
    expect(go("app://paged/api/ai/v1/messages")).toMatchObject({ status: 503 });
    expect(go("app://paged/api/ml/health")).toMatchObject({ status: 503 });
    expect(go("app://paged/api/csp-report")).toMatchObject({
      status: 204,
      readBody: "csp-report",
    });
    expect(go("app://paged/api/aix")).toMatchObject({ status: 404 });
  });

  test("names a type for the extensions the build emits", () => {
    for (const ext of [
      ".html",
      ".js",
      ".css",
      ".wasm",
      ".json",
      ".svg",
      ".woff2",
      ".ttf",
      ".onnx",
    ]) {
      expect(MIME[ext]).toBeDefined();
    }
  });
});
