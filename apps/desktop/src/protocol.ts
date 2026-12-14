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

// The editor's build served at app://paged/. The scheme is registered as
// standard and secure: a standard scheme gives the page a real origin (an
// opaque one would break OPFS, IndexedDB, localStorage and every
// `location.origin` the editor builds URLs from), a secure one makes it a
// secure context (OPFS, persist(), Web Locks), and with the COOP and COEP
// headers of _headers the page is cross-origin isolated (SharedArrayBuffer).

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { net, protocol } from "electron";

import { parseHeaders } from "./headers.ts";
import { SCHEME } from "./identity.ts";
import { route } from "./serve.ts";

/** Before the app is ready: the scheme's privileges. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        codeCache: true,
      },
    },
  ]);
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export interface ServeEvents {
  /** A policy of _headers reported a violation. */
  cspReport(report: string): void;
  /** The page asked for a path the build does not have. */
  miss(pathname: string): void;
}

/** Once the app is ready: serve `root`, the editor's build. */
export function serveEditor(root: string, events: ServeEvents): void {
  const rules = parseHeaders(readFileSync(join(root, "_headers"), "utf8"));
  protocol.handle(SCHEME, async (request) => {
    const r = route(request.url, root, rules, isFile);
    const headers = new Headers();
    for (const [name, value] of r.headers) headers.append(name, value);
    if (r.kind === "empty") {
      if (r.readBody === "csp-report") events.cspReport(await request.text());
      if (r.status === 404) events.miss(new URL(request.url).pathname);
      return new Response(r.status === 204 ? null : "", {
        status: r.status,
        headers,
      });
    }
    // Streamed: the engine's wasm alone is tens of megabytes, and
    // WebAssembly.instantiateStreaming compiles while it arrives.
    const file = await net.fetch(pathToFileURL(r.file).toString());
    headers.set("Content-Length", String(statSync(r.file).size));
    return new Response(file.body, { status: r.status, headers });
  });
}
