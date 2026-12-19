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

// Convert placed PDF to vectors says when it does not apply (Direct
// Layout 08.11): one selected frame whose placed file is a PDF (or an
// Illustrator file with PDF content), read as the converter reads it.

import { describe, expect, it } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import { convertEligibility } from "../src/vectors/convert-eligibility";

const enc = (s: string) => new TextEncoder().encode(s);
const frame = (id: string): ElementId => ({ kind: "rectangle", id });

/** A host whose selection the test sets; frames hold the files given.
 *  `lagging`: the change is told before `get()` holds it, as the editor's
 *  host tells it (the engine's answer first, the editor's state after). */
function hostWith(
  files: Record<string, Uint8Array | null>,
  { lagging = false } = {},
) {
  let selection: ElementId[] = [];
  let document = "a";
  let onScreen = files;
  const listeners = new Set<(ids: ElementId[]) => void>();
  const opened = new Set<() => void>();
  const host = {
    selection: {
      get: () => selection,
      onDidChange(l: (ids: ElementId[]) => void) {
        listeners.add(l);
        return { dispose: () => listeners.delete(l) };
      },
    },
    document: {
      activeId: () => document,
      onDidOpen(l: () => void) {
        opened.add(l);
        return { dispose: () => opened.delete(l) };
      },
      elementGeometry: async (ids: ElementId[]) =>
        ids.map((id) => ({
          id,
          pageId: "p1",
          hasImage: onScreen[String(id.id)] != null,
        })),
    },
    assets: {
      getPlacedImage: async (id: string) =>
        onScreen[id] ? { bytes: onScreen[id] } : null,
    },
  } as unknown as BundleHost;
  return {
    host,
    async select(ids: ElementId[]) {
      if (!lagging) selection = ids;
      for (const l of listeners) l(ids);
      selection = ids;
      // The document reads settle.
      await new Promise((r) => setTimeout(r, 0));
    },
    /** Put another document on screen, the same frame selected in it. */
    async show(id: string, its: Record<string, Uint8Array | null>) {
      document = id;
      onScreen = its;
      for (const l of opened) l();
    },
  };
}

describe("Convert placed PDF to vectors: eligibility", () => {
  it("applies to one frame holding a placed PDF, and says why for anything else", async () => {
    const { host, select } = hostWith({
      pdf: enc("%PDF-1.7\n…"),
      ai: enc("%!PS-Adobe-3.0\n…"),
      photo: Uint8Array.of(0x89, 0x50, 0x4e, 0x47),
      empty: null,
    });
    const e = convertEligibility(host);
    const one = "Select one placed PDF or Illustrator frame.";
    const not = "The selection is not a placed PDF or Illustrator file.";

    await select([]);
    expect(e.applicability()).toEqual({ state: "disabled", reason: one });
    await select([frame("pdf"), frame("photo")]);
    expect(e.applicability()).toEqual({ state: "disabled", reason: one });
    await select([{ kind: "graphicLine", id: "l" }]);
    expect(e.applicability()).toEqual({ state: "disabled", reason: not });

    await select([frame("pdf")]);
    expect(e.applicability()).toEqual({ state: "here" });
    for (const id of ["ai", "photo", "empty"]) {
      await select([frame(id)]);
      expect(e.applicability(), id).toEqual({ state: "disabled", reason: not });
    }
    e.dispose();
  });

  it("asks each document of its own frame: a copy's holds its own picture", async () => {
    const pdf = enc("%PDF-1.7\n…");
    const { host, select, show } = hostWith({ f: null });
    const e = convertEligibility(host);
    await select([frame("f")]);
    expect(e.applicability().state).toBe("disabled");
    // The other one's answer is never this one's, before or after its own.
    await show("b", { f: pdf });
    expect(e.applicability()).toEqual({ state: "here" });
    await new Promise((r) => setTimeout(r, 0));
    expect(e.applicability()).toEqual({ state: "here" });
    await show("a", { f: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(e.applicability().state).toBe("disabled");
    e.dispose();
  });

  it("says when the document's answer lands, so the menus ask again", async () => {
    // The editor's host: the change is told before `get()` holds it.
    const { host, select } = hostWith(
      { pdf: enc("%PDF-1.7\n…"), empty: null },
      { lagging: true },
    );
    const e = convertEligibility(host);
    let told = 0;
    const sub = e.onDidChange(() => told++);

    // The kinds answer at once: nothing to read, nothing to tell.
    await select([]);
    expect(told).toBe(0);
    // A frame: offered until the read lands, then the read's answer, told.
    await select([frame("empty")]);
    expect(told).toBe(1);
    expect(e.applicability().state).toBe("disabled");
    await select([frame("pdf")]);
    expect(told).toBe(2);
    expect(e.applicability()).toEqual({ state: "here" });

    sub.dispose();
    await select([frame("empty")]);
    expect(told).toBe(2);
    e.dispose();
  });
});
