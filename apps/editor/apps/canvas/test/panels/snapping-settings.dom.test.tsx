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

// Settings ▸ Snapping (Direct Layout ST, the brief's 12.19) over the real
// engine: the capture distance is measured on screen, so a point three
// screen pixels from a frame's corner snaps at 100 % and at 400 % alike;
// the platform's bypass key (Cmd on macOS, Ctrl elsewhere) releases it;
// and a distance outside 1–20 px is refused, typed or stored.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import {
  createEditorScope,
  setEditorStorage,
  setViewPreferences,
  snapBypassHeld,
  viewPreferences,
  type CanvasPointerEvent,
} from "@paged-media/shell";
import { createHostSnapper } from "@paged-media/tools";

import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

function Empty() {
  return null;
}

describe("Settings ▸ Snapping", () => {
  test("DL-12.19 — three screen pixels from a corner snap at 100 % and at 400 %, the bypass key releases it, and a capture distance outside 1–20 px is refused", async () => {
    const h = await mountPanel(Empty, { id: "test.snapping" });
    const pageId = String(h.handle!.pageIds[0]);
    await h.mutate({
      op: "insertFrame",
      args: { pageId, bounds: [100, 100, 200, 300] },
    } as Mutation);
    await h.settle();
    const snapper = createHostSnapper(() => h.paged);
    const at = (
      scale: number,
      modifiers: { cmd?: boolean; ctrl?: boolean } = {},
    ) =>
      snapper.snapAsync(
        pageId,
        // Three screen pixels off the corner, diagonally (2.1 px each way).
        [100 - 2.1 / scale, 100 - 2.1 / scale],
        { modifiers } as unknown as CanvasPointerEvent,
        1 / scale,
      );
    for (const scale of [1, 4]) {
      snapper.reset();
      expect({ scale, point: await at(scale) }).toEqual({
        scale,
        point: [100, 100],
      });
    }
    // Measured on screen: six screen pixels away (1.5 pt at 400 %, less
    // than the four the distance would be in points) is out of reach.
    for (const scale of [1, 4]) {
      snapper.reset();
      const far: [number, number] = [100 - 4.3 / scale, 100 - 4.3 / scale];
      expect(
        await snapper.snapAsync(
          pageId,
          far,
          { modifiers: {} } as unknown as CanvasPointerEvent,
          1 / scale,
        ),
      ).toEqual(far);
    }
    // The bypass: Cmd on macOS, Ctrl elsewhere; either way it is the
    // platform's primary modifier.
    const bypass = snapBypassHeld({ cmd: true })
      ? { cmd: true }
      : { ctrl: true };
    for (const scale of [1, 4]) {
      snapper.reset();
      const free = [100 - 2.1 / scale, 100 - 2.1 / scale];
      expect(await at(scale, bypass)).toEqual(free);
    }

    // The capture distance: 1–20 screen px, typed or stored.
    for (const refused of [0, 0.5, 21, 50]) {
      setViewPreferences(h.scope, { tolerancePx: refused });
      expect(viewPreferences(h.scope).tolerancePx).toBe(4);
    }
    setViewPreferences(h.scope, { tolerancePx: 12 });
    expect(viewPreferences(h.scope).tolerancePx).toBe(12);
    const stored = createEditorScope();
    const data = new Map([
      ["paged.viewPreferences", JSON.stringify({ tolerancePx: 50 })],
    ]);
    setEditorStorage(stored, {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    });
    expect(viewPreferences(stored).tolerancePx).toBe(4);
  });
});
