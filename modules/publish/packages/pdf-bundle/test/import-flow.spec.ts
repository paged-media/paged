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

// The import flow and the open documents: the destination pages are those
// of the document on screen, never of one left behind.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { flowView, importFlow } from "../src/vectors/import-flow";

/** A host with a page per document, each document's reads answered when the
 *  test says so. */
function hostWith(active: string) {
  const opened = new Set<() => void>();
  const waiting: (() => void)[] = [];
  const doors = (of: () => string) => ({
    activeId: () => active,
    meta: async () => ({ activePage: `${of()}-1` }),
    collection: (_name: string) => {
      const doc = of();
      return new Promise((resolve) =>
        waiting.push(() =>
          resolve([{ selfId: `${doc}-1`, name: doc, sizePt: [100, 100] }]),
        ),
      );
    },
    onDidChange: () => ({ dispose() {} }),
    onDidOpen(l: () => void) {
      opened.add(l);
      return { dispose: () => opened.delete(l) };
    },
  });
  const kept = new Map<string, unknown>();
  const host = {
    supports: () => false,
    document: doors(() => active),
    forDocument(id: string) {
      if (!kept.has(id)) kept.set(id, { document: doors(() => id) });
      return kept.get(id);
    },
  } as unknown as BundleHost;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    host,
    async show(id: string) {
      active = id;
      for (const l of [...opened]) l();
      await settle();
    },
    /** Answer the page reads out so far, in this order. */
    async answer(...order: number[]) {
      await settle();
      const out = waiting.splice(0);
      for (const i of order) {
        out[i]!();
        await settle();
      }
    },
  };
}

describe("the import flow's destination", () => {
  it("is a page of the document on screen, however late another's answer is", async () => {
    const h = hostWith("a");
    const flow = importFlow(h.host);
    const close = flow.open();
    await h.answer(0);
    expect(flowView(flow.get()).destination?.id).toBe("a-1");
    flow.setTarget("a-1");
    // Nothing to place on until the other document's pages are read.
    await h.show("b");
    expect(flowView(flow.get()).blocked).toBe("noTarget");
    await h.show("a");
    // The answer for b comes last, and is not taken.
    await h.answer(1, 0);
    expect(flowView(flow.get()).destination?.id).toBe("a-1");
    close();
  });
});
