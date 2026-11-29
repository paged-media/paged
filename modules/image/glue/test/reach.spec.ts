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

// Features that were built engine-side with no way in: Define pattern →
// Fill with pattern, Shape blur (the pattern is its shape), smart
// objects. Real engine wasm; Node has no WebGPU, so the GPU fills are
// pinned to their honest decline, and the CPU half (the pattern
// capture) is checked for real. The panel sections that reach them are
// reach-sections.dom.test.tsx.

import { describe, expect, it } from "bun:test";

import { createBundleHost } from "@paged-media/plugin-sdk";
import type { PluginManifest } from "@paged-media/plugin-api";
import manifestJson from "@paged-media/image-manifest/manifest.json";

import { createImageSession } from "../src/session";
import {
  makeFakeEditor,
  mapBacking,
  psdBytes,
  shellStub,
  silentConsole,
} from "./helpers";

function open() {
  const fake = makeFakeEditor();
  const handle = createBundleHost(
    () => fake.editor,
    manifestJson as PluginManifest,
    {
      console: silentConsole,
      storage: mapBacking(),
      shell: shellStub(),
    },
  );
  return { handle, session: createImageSession(handle.host) };
}

describe("Define pattern / Fill with pattern / Shape blur", () => {
  it("fill and shape blur say a pattern is needed before one is defined", async () => {
    const { handle, session } = open();
    expect(await session.importBytes("p.psd", psdBytes())).toBe(true);
    expect(await session.fillWithPattern()).toBe(false);
    expect(session.state().status).toMatch(/No pattern defined/);
    expect(await session.shapeBlurWithPattern()).toBe(false);
    expect(session.state().status).toMatch(/define one first/);
    session.dispose();
    handle.dispose();
  });

  it("Define pattern captures the whole image when nothing is selected", async () => {
    const { handle, session } = open();
    expect(await session.importBytes("p.psd", psdBytes())).toBe(true);
    expect(session.definePattern()).toBe(true);
    expect(session.state().pattern).toEqual({ width: 2, height: 1 });
    session.dispose();
    handle.dispose();
  });

  it("with a pattern, the fill reaches the engine and declines only for want of a GPU", async () => {
    const { handle, session } = open();
    expect(await session.importBytes("p.psd", psdBytes())).toBe(true);
    session.definePattern();
    expect(session.state().gpu).toBe(false);
    expect(await session.fillWithPattern()).toBe(false);
    expect(session.state().status).toMatch(/GPU|WebGPU|init_gpu/);
    expect(await session.shapeBlurWithPattern()).toBe(false);
    expect(session.state().status).toMatch(/GPU|WebGPU|init_gpu/);
    session.dispose();
    handle.dispose();
  });

  it("Define pattern with nothing ingested says so", () => {
    const { handle, session } = open();
    expect(session.definePattern()).toBe(false);
    expect(session.state().status).toMatch(/Nothing ingested/);
    session.dispose();
    handle.dispose();
  });
});

describe("smart objects", () => {
  it("converting the active layer reaches the engine (a one-layer stack, no GPU)", async () => {
    const { handle, session } = open();
    expect(await session.importBytes("p.psd", psdBytes())).toBe(true);
    const active = session.state().layers.active;
    expect(active).toBe(0);
    expect(await session.makeLayerSmart(active)).toBe(true);
    expect(session.state().layers.layers[0]?.kind).toBe("smart");
    session.dispose();
    handle.dispose();
  });
});
