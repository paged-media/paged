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

// Vite's module features, for app code run under `bun test` (preloaded
// by the panel lane). Bun resolves `?url` imports to the file's path on
// its own; it has no `import.meta.glob`, which one module the panels
// reach uses (src/assets/libraries: the bundled swatch libraries). This
// plugin rewrites `import.meta.glob(pattern, options)` in the app's
// source to a call that globs the same files from that module's folder
// and answers what Vite answers for the `?url` + default-import form
// the app uses: `{ "./dir/file": () => Promise<url> }`, or the URLs
// themselves with `eager: true`. The URL is the file's path. It also
// answers the app's `?worker` imports and its one virtual module (below).

import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

interface GlobOptions {
  eager?: boolean;
}

function viteGlob(
  dir: string,
  pattern: string,
  options: GlobOptions = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const glob = new Bun.Glob(pattern.replace(/^\.\//, ""));
  for (const file of [...glob.scanSync({ cwd: dir })].sort()) {
    const url = join(dir, file);
    out[`./${file}`] = options.eager ? url : () => Promise.resolve(url);
  }
  return out;
}

(globalThis as { __pagedViteGlob?: typeof viteGlob }).__pagedViteGlob =
  viteGlob;

const APP_SOURCE = /\/apps\/editor\/apps\/canvas\/src\/.*\.tsx?$/;

plugin({
  name: "paged-vite-glob",
  setup(build) {
    build.onLoad({ filter: APP_SOURCE }, ({ path }) => {
      const source = readFileSync(path, "utf8");
      const loader = path.endsWith(".tsx") ? "tsx" : "ts";
      const dir = JSON.stringify(dirname(path));
      const contents = source.includes("import.meta.glob")
        ? source.replace(
            /import\.meta\.glob(<[^>]*>)?\(/g,
            `(globalThis as any).__pagedViteGlob(${dir}, `,
          )
        : source;
      // Bun gives a file to the first plugin that matches it, so this one
      // keeps the app's sources: under the React Compiler preload
      // (tooling/js/bun-react-compiler.ts) it hands them on to be compiled.
      const compile = (
        globalThis as {
          __pagedCompileReact?: (path: string, source: string) => string;
        }
      ).__pagedCompileReact;
      return { contents: compile ? compile(path, contents) : contents, loader };
    });
  },
});

// A `?worker` import is Vite's module-worker constructor. Under bun test
// it is one that refuses to start: the app constructs its workers (the
// render worker, the library, the local models) only when it uses them,
// and a test that mounts the app's root brings its own engine. A
// `?worker&url` import is the worker script's URL: the file's path.
plugin({
  name: "paged-worker-imports",
  setup(build) {
    build.onResolve({ filter: /\?worker(&url)?$/ }, ({ path, importer }) => {
      const [spec, query] = path.split("?") as [string, string];
      const file = spec.startsWith(".")
        ? join(dirname(importer), spec)
        : Bun.resolveSync(spec, dirname(importer));
      return { path: `${file}?${query}`, namespace: "paged-worker" };
    });
    // A package's worker (`@paged-media/image/decode-worker?worker&url`)
    // reaches no resolve hook: it is loaded as the file with the query on.
    const load = ({ path }: { path: string }) => {
      const file = path.replace(/\?worker(&url)?$/, "");
      return {
        contents: path.endsWith("&url")
          ? `export default ${JSON.stringify(file)};`
          : `export default class {
  constructor() {
    throw new Error(${JSON.stringify(`no module worker under bun test: ${file}`)});
  }
}`,
        loader: "js" as const,
      };
    };
    build.onLoad({ filter: /.*/, namespace: "paged-worker" }, load);
    build.onLoad({ filter: /\?worker(&url)?$/ }, load);
  },
});

// `virtual:paged-modules` (vite.config.ts `pagedModules`): the module
// manifest of a build that serves no module, which is what a production
// build not deployed against the module host answers: each bundle loads
// its own copy of its wasm.
plugin({
  name: "paged-modules",
  setup(build) {
    build.module("virtual:paged-modules", () => ({
      contents: "export default { host: null, packages: {}, plugins: {} };",
      loader: "js",
    }));
  },
});
