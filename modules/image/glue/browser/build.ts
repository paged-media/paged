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

// Bundles page.ts for the browser (browser/run.mjs serves it).

import { join } from "node:path";

const here = import.meta.dir;
const result = await Bun.build({
  entrypoints: [join(here, "page.ts")],
  target: "browser",
  outdir: join(here, "out"),
  define: { "process.env.NODE_ENV": '"production"' },
  external: ["node:*"],
  plugins: [
    {
      name: "image-browser-test",
      setup(build) {
        // The test helpers use `vi.fn` for a few stubs.
        build.onResolve({ filter: /^bun:test$/ }, () => ({
          path: "bun-test",
          namespace: "shim",
        }));
        build.onLoad({ filter: /.*/, namespace: "shim" }, () => ({
          contents: "export const vi = { fn: (f) => f };",
          loader: "js",
        }));
        build.onResolve({ filter: /image_js_bg\.wasm\?url$/ }, () => ({
          path: "image-wasm",
          namespace: "wasm-url",
        }));
        build.onLoad({ filter: /.*/, namespace: "wasm-url" }, () => ({
          contents: 'export default "/image.wasm";',
          loader: "js",
        }));
      },
    },
  ],
});
if (!result.success) {
  console.error(result.logs.join("\n"));
  process.exit(1);
}
