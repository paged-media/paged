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

// Edit ▸ Undo and Redo name their step (the Direct Layout brief's 08.02):
// the document's next step as the History panel names it, read after each
// change the client reports; while an edit context owns undo (paged.image's
// pixel journal) the context's own step; leaving it, the document's again.

import { describe, expect, test } from "bun:test";

import type { WorkerToMain } from "@paged-media/client";

import { EDIT_MENU_ITEMS } from "../../../src/commands/app/edit";
import {
  documentSteps,
  type UndoStepClient,
} from "../../../src/commands/app/undo-steps";

type Step = { label: string; key?: string | null; appliedSeq: number };

/** A client whose timeline the test writes; each change it reports is a
 *  `mutationApplied`. */
function fakeClient() {
  const listeners = new Set<(msg: WorkerToMain) => void>();
  const log = { undo: [] as Step[], redo: [] as Step[] };
  let reads = 0;
  const client: UndoStepClient = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async undoLog(limit) {
      reads += 1;
      const n = limit ?? log.undo.length;
      return {
        undo: log.undo.slice(-n) as never,
        redo: log.redo.slice(0, n) as never,
      };
    },
  };
  return {
    client,
    log,
    reads: () => reads,
    change() {
      for (const l of [...listeners])
        l({ kind: "mutationApplied", payload: {} } as unknown as WorkerToMain);
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

const [UNDO, REDO] = EDIT_MENU_ITEMS as unknown as [
  { labelFor: (s: unknown) => string | null },
  { labelFor: (s: unknown) => string | null },
];

/** The editor handle the menu evaluates against: a document, the client,
 *  and the active edit context (a stand-in for paged.image's). */
function editor(
  client: UndoStepClient,
  context: { undoLabel?: () => string | null } | null,
) {
  return {
    client,
    document: { handle: { pageCount: 1 } },
    editContext: context ? { type: "rasterImage" } : null,
    registries: {
      editContexts: {
        get: (type: string) =>
          type === "rasterImage" && context
            ? { onUndo: () => true, ...context }
            : undefined,
      },
    },
  };
}

describe("Edit ▸ Undo names its step (08.02)", () => {
  test("the document's step, the image's while it owns undo, the document's again after leaving it", async () => {
    const f = fakeClient();
    // Nothing read yet: the plain label.
    expect(UNDO.labelFor(editor(f.client, null))).toBeNull();
    f.log.undo.push({
      label: "Insert frame",
      key: "insertFrame",
      appliedSeq: 1,
    });
    f.change();
    await settle();
    expect(UNDO.labelFor(editor(f.client, null))).toBe("Undo Insert frame");

    // Inside the image: its own journal's step, never the document's.
    const image = { undoLabel: () => "Brush stroke" };
    expect(UNDO.labelFor(editor(f.client, image))).toBe("Undo Brush stroke");
    // An image step with no name: the plain label, still not the document's.
    expect(
      UNDO.labelFor(editor(f.client, { undoLabel: () => null })),
    ).toBeNull();

    // Leaving commits the pixels: one document step, which Undo names.
    f.log.undo.push({
      label: "replaceImageBytes",
      key: "replaceImageBytes",
      appliedSeq: 2,
    });
    f.change();
    await settle();
    expect(UNDO.labelFor(editor(f.client, null))).toBe("Undo Edit image");

    // Undone: Redo names it, Undo the step before.
    f.log.redo.unshift(f.log.undo.pop()!);
    f.change();
    await settle();
    expect(UNDO.labelFor(editor(f.client, null))).toBe("Undo Insert frame");
    expect(REDO.labelFor(editor(f.client, null))).toBe("Redo Edit image");
  });

  test("a burst of changes reads the timeline one read at a time, and the last read wins", async () => {
    const f = fakeClient();
    documentSteps(f.client);
    await settle();
    const before = f.reads();
    for (let i = 1; i <= 20; i++) {
      f.log.undo.push({ label: `Step ${i}`, appliedSeq: i });
      f.change();
    }
    await settle();
    await settle();
    // The read under way, then one more for everything after it.
    expect(f.reads() - before).toBeLessThanOrEqual(2);
    expect(documentSteps(f.client).undo?.label).toBe("Step 20");
  });

  test("no document: the plain label", () => {
    const f = fakeClient();
    expect(
      UNDO.labelFor({ client: f.client, document: { handle: null } }),
    ).toBeNull();
  });
});
