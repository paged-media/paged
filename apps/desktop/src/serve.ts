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

// What a request to app://paged/ answers, decided without Electron so the
// tests can hold every case. protocol.ts streams the file a route names.

import { extname, resolve, sep } from "node:path";

import { headersFor, type HeaderRule } from "./headers.ts";
import { HOST } from "./identity.ts";

/** The type of every file the editor's build emits, by extension. The
 *  build emits one worker with a `.ts` name (the shell's sample bundle);
 *  it is JavaScript. `scripts/package.mjs` refuses a build with a file
 *  whose extension is missing here, so nothing ships as
 *  application/octet-stream by accident. */
export const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".onnx": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  // Swatch libraries, templates and colour profiles the editor reads as bytes.
  ".ase": "application/octet-stream",
  ".paged": "application/octet-stream",
  ".icc": "application/vnd.iccprofile",
  // A file without an extension (the data bundle's SOURCE_HASH).
  "": "application/octet-stream",
};

/** Files of the build that are never served: the Pages configuration. */
const NOT_SERVED = new Set(["/_headers", "/_redirects"]);

export type Route =
  | { kind: "file"; file: string; status: 200; headers: [string, string][] }
  | {
      kind: "empty";
      status: number;
      headers: [string, string][];
      readBody?: "csp-report";
    };

/** The editor's same-origin endpoints that play.paged.media answers with a
 *  Pages Function or a proxy. The app has neither in v1 (PM-0024):
 *
 *  - /api/ai and /api/ml answer 503, the one status the editor reads as
 *    "not available here" (packages/shell/src/ai/availability.ts). A 404 would
 *    read as available and every request would then fail.
 *  - /api/csp-report takes the report and answers 204: the policies in
 *    _headers post their violations there. */
function apiRoute(pathname: string): Route | undefined {
  if (pathname === "/api/csp-report")
    return { kind: "empty", status: 204, headers: [], readBody: "csp-report" };
  for (const unavailable of ["/api/ai", "/api/ml"]) {
    if (pathname === unavailable || pathname.startsWith(`${unavailable}/`)) {
      return {
        kind: "empty",
        status: 503,
        headers: [["Content-Type", "text/plain; charset=utf-8"]],
      };
    }
  }
  return undefined;
}

/**
 * The route of `url` under the editor's build at `root`.
 *
 * `isFile(path)` says whether a path is a regular file. A path that leaves
 * `root`, a malformed escape, another host and a missing file answer 404;
 * unlike a single-page host, a missing file is never answered with
 * index.html.
 */
export function route(
  url: string,
  root: string,
  rules: HeaderRule[],
  isFile: (path: string) => boolean,
): Route {
  const notFound: Route = {
    kind: "empty",
    status: 404,
    headers: [["Content-Type", "text/plain; charset=utf-8"]],
  };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return notFound;
  }
  if (parsed.host !== HOST) return notFound;
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return notFound;
  }
  if (pathname.includes("\0") || pathname.includes("\\")) return notFound;
  const api = apiRoute(pathname);
  if (api) return api;
  if (pathname === "/") pathname = "/index.html";
  if (NOT_SERVED.has(pathname)) return notFound;
  const base = resolve(root);
  const file = resolve(base, `.${pathname}`);
  if (!file.startsWith(base + sep) || !isFile(file)) return notFound;
  const headers = headersFor(rules, pathname);
  headers.push([
    "Content-Type",
    MIME[extname(file).toLowerCase()] ?? MIME[""]!,
  ]);
  return { kind: "file", file, status: 200, headers };
}
