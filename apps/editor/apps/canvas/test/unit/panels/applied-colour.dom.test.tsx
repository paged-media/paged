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

// The Color panel's applied-colour readout (`AppliedColour`) follows every
// change of the document, not only a panel's writes: a script that edits
// the swatch, or a gesture that commits, refreshes it as an undo does. A
// message that changes nothing (a selection, a stats reply) does not ask
// the engine again.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  ColorPreview,
  WorkerToMain,
} from "@paged-media/client";
import { CanvasClientProvider } from "@paged-media/shell";

import { AppliedColour } from "../../../src/panels/color/color-panel";

afterEach(cleanup);

const stats = { hits: 0, misses: 0, len: 0, capacity: 0, rebuildMs: 0 };

/** A client that answers `colorPreview` with the swatch's current hex, and
 *  lets the test send the worker's messages. */
function fakeClient(initial: string) {
  const listeners = new Set<(m: WorkerToMain) => void>();
  let hex = initial;
  const asked: string[] = [];
  const client = {
    subscribe(fn: (m: WorkerToMain) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async colorPreview(swatchId: string): Promise<ColorPreview> {
      asked.push(swatchId);
      return {
        name: "Brand",
        model: "Process",
        rgbHex: hex,
        cmyk: null,
      } as unknown as ColorPreview;
    },
  };
  return {
    client: client as unknown as CanvasClient,
    asked,
    recolour: (next: string) => {
      hex = next;
    },
    emit: (kind: string, payload: unknown) =>
      act(async () => {
        for (const l of listeners)
          l({ seq: null, kind, payload } as unknown as WorkerToMain);
        await new Promise((r) => setTimeout(r, 0));
      }),
  };
}

async function mount(initial: string) {
  const fake = fakeClient(initial);
  const view = render(
    <CanvasClientProvider client={fake.client}>
      <AppliedColour swatchId="Color/u1" />
    </CanvasClientProvider>,
  );
  await act(() => new Promise((r) => setTimeout(r, 0)));
  const rgb = () =>
    view.container.querySelector("[data-color-rgb]")?.textContent ?? null;
  return { ...fake, rgb };
}

describe("Color panel: the applied colour follows every change", () => {
  test("a script that recolours the swatch refreshes the readout", async () => {
    const h = await mount("#ff0000");
    expect(h.rgb()).toBe("#ff0000");
    h.recolour("#00ff00");
    await h.emit("scriptResult", {
      output: [],
      error: null,
      writes: 1,
      pageIds: [],
    });
    expect(h.rgb()).toBe("#00ff00");
  });

  test("a committed gesture refreshes the readout", async () => {
    const h = await mount("#ff0000");
    h.recolour("#0000ff");
    await h.emit("gestureCommitted", {
      handle: 1,
      appliedSeq: 3,
      pageIds: ["p1"],
      cacheStats: stats,
    });
    expect(h.rgb()).toBe("#0000ff");
  });

  test("a message that changes nothing asks the engine nothing", async () => {
    const h = await mount("#ff0000");
    const before = h.asked.length;
    h.recolour("#00ff00");
    await h.emit("stats", {});
    await h.emit("elementSelectionApplied", { ids: [] });
    expect(h.asked.length).toBe(before);
    expect(h.rgb()).toBe("#ff0000");
  });
});
