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

// What a real browser is asked (browser/run.mjs): does its compiler take
// every kernel, and does the session draw the layer styles Photoshop drew.
// The native GPU tests cannot answer either: naga accepts WGSL a browser
// refuses, and a refused shader reads back as zeros without an error.

import { createBundleHost } from "@paged-media/plugin-sdk";

import manifest from "../../manifest/manifest.json";
import { bootEngine } from "../src/engine";
import { createImageSession } from "../src/session";
import {
  makeFakeEditor,
  mapBacking,
  shellStub,
  silentConsole,
} from "../test/helpers";

const bytesOf = async (url: string) =>
  new Uint8Array(await (await fetch(url)).arrayBuffer());

function openSession() {
  const fake = makeFakeEditor();
  const bundle = createBundleHost(() => fake.editor, manifest as never, {
    console: silentConsole,
    storage: mapBacking(),
    shell: shellStub(),
  });
  const session = createImageSession(bundle.host);
  return {
    session,
    close() {
      session.dispose();
      bundle.dispose();
    },
  };
}

/** Compile every kernel; answer the ones the browser refuses. */
async function compileKernels() {
  await bootEngine();
  const url = "/image_js.js";
  const glue = (await import(/* @vite-ignore */ url)) as {
    default(o: { module_or_path: string }): Promise<unknown>;
    kernel_sources(): string;
  };
  await glue.default({ module_or_path: "/image.wasm" });
  const sources = JSON.parse(glue.kernel_sources()) as Record<string, string>;
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error("no WebGPU adapter");
  const device = await adapter.requestDevice();
  const compile = async (code: string) =>
    (await device.createShaderModule({ code }).getCompilationInfo()).messages
      .filter((m) => m.type === "error")
      .map((m) => `line ${m.lineNum}: ${m.message}`);
  const refused: string[] = [];
  device.pushErrorScope("validation");
  for (const [id, code] of Object.entries(sources)) {
    for (const error of await compile(code)) refused.push(`${id}: ${error}`);
  }
  // The check can see a refusal: this is what a browser does not take.
  const control = await compile(
    "fn f(a: u32) -> u32 { return a * 3u ^ a * 5u; }",
  );
  await device.popErrorScope();
  return {
    kernels: Object.keys(sources).length,
    refused,
    control: control.length,
  };
}

/** Mean absolute difference of premultiplied RGBA, in 8-bit levels. */
function difference(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i + 3]! - b[i + 3]!);
    for (let k = 0; k < 3; k++) {
      sum += Math.abs(a[i + k]! * a[i + 3]! - b[i + k]! * b[i + 3]!) / 255;
    }
  }
  return sum / a.length;
}

/** Draw one style document and compare it with Photoshop's picture of it. */
async function drawStyle(name: string) {
  const [psd, png] = await Promise.all([
    bytesOf(`/styles/${name}.psd`),
    bytesOf(`/styles/${name}.png`),
  ]);
  const { session, close } = openSession();
  try {
    if (!(await session.importBytes(`${name}.psd`, psd)))
      throw new Error(session.state().status);
    const { width, height } = session.state().source!;
    const drawn = session.readPixels(0, 0, width, height)!.rgba;
    const engine = await bootEngine();
    const ref = engine.decode(png);
    const wanted = Uint8Array.from(
      engine.tile(ref.handle, 0, 0, ref.width, ref.height),
    );
    engine.freeImage(ref.handle);
    if (wanted.length !== drawn.length) throw new Error("another size");
    return {
      name,
      gpu: session.state().gpu,
      blank: drawn.every((v) => v === 0),
      wantedBlank: wanted.every((v) => v === 0),
      error: difference(new Uint8Array(drawn), wanted),
    };
  } finally {
    close();
  }
}

Object.assign(window, { imageTest: { compileKernels, drawStyle } });
