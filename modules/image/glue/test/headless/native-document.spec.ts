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

// @feat: image.object-model
//
// A document whose picture a script edited on the native host (`paged run`,
// a job, MCP; engine ADR 1571) is the editor's own: its layers are there by
// address and in the session, nothing is written into it by opening it, and
// an edit goes on from the revision the host wrote. The file is held to what
// the host makes by engine/core/crates/paged-host/tests/it/image.rs.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";

import { bundleOnHeadless, C } from "../command-kit";

const FILE = new URL("../fixtures/native-layers.paged", import.meta.url);
const FRAME = "u1";
const I = "plugin:media.paged.image";
const IMAGE = `${I}/image/${FRAME}`;
const NIGHT = `${I}/adjustment/${FRAME}/3`;

describe("a picture whose layers the native host wrote", () => {
  const open = async () => {
    const k = await bundleOnHeadless(new Uint8Array(readFileSync(FILE)), FRAME);
    const value = async (address: string, path: string) => {
      const v = await k.h.objects.get(address as never, path);
      return v.kind === "value" ? v.value : v;
    };
    return { ...k, value };
  };

  it("is read by address, and a write is its next revision", async () => {
    const k = await open();
    expect(await k.value(IMAGE, "layerCount")).toBe(3);
    expect(await k.value(IMAGE, "revision")).toBe(2);
    expect(await k.value(`${I}/layer/${FRAME}/2`, "name")).toBe("Badge");
    expect(await k.value(`${I}/layer/${FRAME}/2`, "hasMask")).toBe(true);
    expect(await k.value(NIGHT, "exposure.ev")).toBe(-1);
    expect(k.changes()).toBe(0);

    const before = await k.framePixels();
    const lighter = await k.h.objects.set(NIGHT as never, "exposure.ev", 0.5);
    expect(lighter.reason ?? "").toBe("");
    expect(await k.value(IMAGE, "revision")).toBe(3);
    const after = await k.framePixels();
    expect(after.px[2]!).toBeGreaterThan(before.px[2]!);
    await k.h.host.document.undo();
    expect(await k.value(NIGHT, "exposure.ev")).toBe(-1);
    expect(await k.framePixels()).toEqual(before);
    k.dispose();
  });

  it("opens in the image editor with its layers, and commits on from there", async () => {
    const k = await open();
    await k.ingest();
    const names = k.session.state().layers.layers.map((l) => l.name);
    expect(names.sort()).toEqual(["Background", "Badge", "Night"]);
    expect(k.session.state().uncommitted).toBe(false);
    expect(k.changes()).toBe(0);
    await k.run(`${C}.rotateCw`);
    await k.commit();
    expect((await k.framePixels()).w).toBe(8);
    expect(await k.value(IMAGE, "revision")).toBe(3);
    expect(await k.value(NIGHT, "exposure.ev")).toBe(-1);
    k.dispose();
  });
});
