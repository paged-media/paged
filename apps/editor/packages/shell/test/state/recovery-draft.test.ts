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

// Work that is in no document yet, in the recovery copy (editor ADR 1204,
// amendment 5): a picture edited and not applied is kept beside the
// document, also when the document itself has nothing to save.

import { describe, expect, test } from "bun:test";

import { withDraftCopy, type DraftCopy } from "@paged-media/helpers";
import type { EditContextContribution } from "@paged-media/plugin-api";
import {
  memoryFs,
  memoryLiveness,
  RecoveryJournal,
} from "@paged-media/repository";

import { contextStoreOf } from "../../src/state/edit-context-stack";
import type { EditContextStore } from "../../src/state/edit-context-store";
import { createEditorScope } from "../../src/state/editor-scope";
import { operationFeedbackOf } from "../../src/state/operation-feedback";
import {
  attachRecovery,
  recoveryGap,
  writeCheckpoint,
} from "../../src/state/recovery";
import { onDraftChange } from "../../src/state/recovery-draft";
import { saveStateOf } from "../../src/state/save-status";

const FRAME = { kind: "rectangle", id: "u7" } as const;

/** An editor with a saved, unchanged document open, and a picture of it
 *  being edited. */
async function editing(maxCheckpointBytes = 100) {
  const journal = new RecoveryJournal(memoryFs(), {
    liveness: memoryLiveness(),
    maxCheckpointBytes,
  });
  const session = await journal.begin();
  const scope = createEditorScope();
  attachRecovery(scope, {
    journal,
    session,
    identify: () => ({ key: "t:1", stable: false }),
    offers: [],
  });
  const save = saveStateOf(scope);
  save.dispatch({
    type: "opened",
    origin: { kind: "file", name: "Annual" } as never,
    at: 1,
  });
  await session.purge();

  const listeners = new Set<() => void>();
  const draft = { revision: 0, bytes: null as Uint8Array | null };
  const copy: DraftCopy = {
    revision: () => draft.revision,
    take: async () => draft.bytes,
    restore: async () => true,
    onDidChange(listener) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
  };
  const contexts = contextStoreOf(scope) as EditContextStore;
  contexts.enter(
    withDraftCopy({ type: "rasterImage" } as EditContextContribution, copy),
    FRAME as never,
  );
  const edit = (revision: number, bytes: Uint8Array | null) => {
    draft.revision = revision;
    draft.bytes = bytes;
    for (const l of [...listeners]) l();
  };
  const document = { mark: 0 };
  const write = () =>
    writeCheckpoint(
      scope,
      {
        editMark: document.mark,
        exportPaged: async () => new Uint8Array(10),
        documentMeta: async () => {
          throw new Error("not used");
        },
      },
      { reason: "idle", name: "Annual", pages: 1 },
    );
  return { scope, journal, session, save, contexts, edit, document, write };
}

describe("a draft in the recovery copy", () => {
  test("is kept over a document with nothing to save, once per edit", async () => {
    const e = await editing();
    expect(await e.write()).toBeNull();

    e.edit(1, new Uint8Array([4, 2]));
    const first = (await e.write())!;
    expect(first.draft).toEqual({
      context: "rasterImage",
      element: FRAME,
      bytes: 2,
    });
    expect(first.edits).toBe(1);
    expect(await e.journal.readDraft(first)).toEqual(new Uint8Array([4, 2]));
    // Nothing new: nothing is written again.
    expect(await e.write()).toBeNull();
    e.edit(2, new Uint8Array([4, 3]));
    expect((await e.write())?.seq).toBeGreaterThan(first.seq);

    // Applied: the document has it, and the next copy no draft.
    e.edit(0, null);
    e.document.mark = 1;
    e.save.dispatch({ type: "dirty", dirty: true });
    const applied = (await e.write())!;
    expect(applied.draft).toBeUndefined();
    expect(applied.edits).toBe(1);
  });

  test("the copy before stays while the draft cannot be written out", async () => {
    const e = await editing();
    e.edit(1, new Uint8Array([4, 2]));
    const kept = (await e.write())!;
    e.edit(2, null);
    expect(await e.write()).toBeNull();
    expect(e.session.latest()?.seq).toBe(kept.seq);
    e.edit(3, new Uint8Array([5]));
    expect((await e.write())?.draft?.bytes).toBe(1);
  });

  test("too large beside the document: the document is kept alone, and the user is told once", async () => {
    const e = await editing(20);
    e.edit(1, new Uint8Array(11));
    const alone = (await e.write())!;
    expect(alone.draft).toBeUndefined();
    expect(recoveryGap(e.scope).current()).toBe("draft-too-large");
    e.edit(2, new Uint8Array(11));
    await e.write();
    const { toasts } = operationFeedbackOf(e.scope).snapshot();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]!.count).toBe(1);
    // It fits again: the notice goes.
    e.edit(3, new Uint8Array(5));
    expect((await e.write())?.draft?.bytes).toBe(5);
    expect(recoveryGap(e.scope).current()).toBeNull();
  });

  test("its changes are heard, and leaving its context is one", async () => {
    const e = await editing();
    let heard = 0;
    const off = onDraftChange(e.scope, () => void (heard += 1));
    heard = 0;
    e.edit(1, new Uint8Array([1]));
    expect(heard).toBe(1);
    e.contexts.pop();
    expect(heard).toBe(2);
    e.edit(2, new Uint8Array([1]));
    expect(heard).toBe(2);
    off();
  });
});
