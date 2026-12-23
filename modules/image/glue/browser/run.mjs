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

// The image engine in a real browser with WebGPU: `bun run test:browser`.
// On macOS the installed Chrome on Metal; elsewhere Playwright's Chromium on
// SwiftShader (software). PAGED_CHROME names another binary.

import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const styles = join(
  here,
  "../../image-conformance/fixtures/photoshop/layer-styles",
);
// Photoshop's own rounding and noise: the worst of the 67 was 3.4 levels
// when this was written (2026-12-23), the median 0.1.
const MAX_ERROR = 4;

const TYPES = {
  html: "text/html",
  js: "text/javascript",
  wasm: "application/wasm",
};
const FILES = {
  "/page.js": join(here, "out/page.js"),
  "/image_js.js": join(here, "../wasm/image_js.js"),
  "/image.wasm": join(here, "../wasm/image_js_bg.wasm"),
};
const server = createServer(async (req, res) => {
  try {
    if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      res.end('<script type="module" src="/page.js"></script>');
      return;
    }
    const style = /^\/styles\/([\w.-]+)$/.exec(req.url ?? "");
    const path = style ? join(styles, style[1]) : FILES[req.url];
    const body = await readFile(path);
    res.setHeader(
      "content-type",
      TYPES[path.split(".").pop()] ?? "application/octet-stream",
    );
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const mac = process.platform === "darwin";
const browser = await chromium.launch({
  ...(process.env.PAGED_CHROME
    ? { executablePath: process.env.PAGED_CHROME }
    : { channel: mac ? "chrome" : "chromium" }),
  args: [
    "--enable-unsafe-webgpu",
    ...(mac
      ? ["--use-angle=metal"]
      : [
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
          "--enable-features=Vulkan",
          "--disable-vulkan-surface",
        ]),
  ],
});
const failures = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => failures.push(`page: ${e.message}`));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => "imageTest" in window);

  const compiled = await page.evaluate(() => window.imageTest.compileKernels());
  failures.push(...compiled.refused);
  if (compiled.kernels === 0) failures.push("no kernel was compiled");
  if (compiled.control === 0)
    failures.push("the browser took the shader it should refuse");
  console.log(
    `${compiled.kernels} kernels compiled, ${compiled.refused.length} refused (Chrome ${browser.version()})`,
  );

  const files = new Set(await readdir(styles));
  const names = [...files]
    .filter((f) => f.endsWith(".psd") && files.has(f.replace(/psd$/, "png")))
    .map((f) => f.slice(0, -4))
    .sort();
  if (names.length === 0) failures.push("no style document was found");
  let worst = { name: "", error: 0 };
  for (const name of names) {
    try {
      const r = await page.evaluate((n) => window.imageTest.drawStyle(n), name);
      if (!r.gpu) failures.push(`${name}: drawn without the GPU`);
      if (r.blank && !r.wantedBlank) failures.push(`${name}: blank`);
      else if (!(r.error <= MAX_ERROR))
        failures.push(`${name}: ${r.error.toFixed(2)} levels off`);
      if (r.error > worst.error) worst = r;
    } catch (e) {
      failures.push(`${name}: ${e.message}`);
    }
  }
  console.log(
    `${names.length} layer styles drawn; the worst, ${worst.name}, is ${worst.error.toFixed(2)} levels off`,
  );
} finally {
  await browser.close();
  server.close();
}
if (failures.length > 0) {
  console.error(`FAILED\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
