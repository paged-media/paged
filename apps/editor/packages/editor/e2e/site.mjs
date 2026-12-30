/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The built package on a page that is not the editor's, as a customer has
// it: the package laid out as npm installs it, bundled by Vite into a plain
// page, and served by two servers, one with the headers of a cross-origin
// isolated page and one without. `bun e2e/site.mjs` builds and serves it
// (after `bun run build`); playwright.config.mjs does.

import { createServer } from "node:http";
import {
  constants,
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(HERE, "..");
const REPO = resolve(PKG, "../../../..");
const ENGINE = join(REPO, "engine/core/packages/canvas-wasm");
const SITE = join(HERE, ".site");
const MODULES = join(SITE, "node_modules/@paged-media");
const OUT = join(SITE, "out");

export const ISOLATED = 5611;
export const PLAIN = 5612;

/** `dir` as npm unpacks it: its `publishConfig` applied. */
function install(name, dir, files) {
  const to = join(MODULES, name);
  mkdirSync(to, { recursive: true });
  for (const f of files)
    cpSync(join(dir, f), join(to, f), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    });
  const { publishConfig = {}, ...manifest } = JSON.parse(
    readFileSync(join(dir, "package.json"), "utf8"),
  );
  writeFileSync(
    join(to, "package.json"),
    JSON.stringify({
      ...manifest,
      ...publishConfig,
      name: `@paged-media/${name}`,
    }),
  );
}

async function bundle() {
  if (!existsSync(join(PKG, "dist/index.js")))
    throw new Error("dist/ is missing: bun run build");
  rmSync(SITE, { recursive: true, force: true });
  install("editor", PKG, ["dist"]);
  install("paged", ENGINE, [
    "paged_canvas_wasm.js",
    "paged_canvas_wasm_bg.wasm",
  ]);
  // The shop's own package: without it the page would be the editor's.
  writeFileSync(
    join(SITE, "package.json"),
    JSON.stringify({ name: "a-shop", private: true, type: "module" }),
  );
  for (const f of ["index.html", "main.js"])
    cpSync(join(HERE, "page", f), join(SITE, f));
  const react = (name) => join(PKG, "node_modules", name);
  await build({
    configFile: false,
    logLevel: "warn",
    root: SITE,
    base: "./",
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: {
        // The demos' template, built through the handle as a host would.
        "@demo/templates": join(
          PKG,
          "../../apps/canvas/src/demos/templates.ts",
        ),
        react: react("react"),
        "react-dom": react("react-dom"),
      },
    },
    build: { outDir: OUT, target: "esnext", chunkSizeWarningLimit: 99999 },
    worker: { format: "es" },
  });
}

const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

/** The host's server. `/self-hosted/` is the README's one directory: the
 *  package's files and the engine's wasm. */
function serve(port, headers) {
  createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    let file = join(OUT, normalize(path));
    if (path.startsWith("/self-hosted/")) {
      const name = normalize(path.slice("/self-hosted".length));
      file = name.endsWith("paged_canvas_wasm_bg.wasm")
        ? join(MODULES, "paged/paged_canvas_wasm_bg.wasm")
        : join(MODULES, "editor/dist", name);
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, headers).end("not found");
      return;
    }
    response.writeHead(200, {
      ...headers,
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    createReadStream(file).pipe(response);
  }).listen(port, "127.0.0.1");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await bundle();
  serve(PLAIN, {});
  serve(ISOLATED, {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "credentialless",
  });
  console.log(`host page: http://127.0.0.1:${ISOLATED}/`);
}
