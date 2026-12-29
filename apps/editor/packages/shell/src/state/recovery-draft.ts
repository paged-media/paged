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

// Editor ADR 1204 (amendment 5) — work that is in no document yet: a
// picture edited and not applied. Where the edit context it is made in
// keeps a copy of its draft (`@paged-media/helpers`, `draft-copy.ts`; the
// built-ins only), the recovery copy holds it beside the document, and a
// restore opens the context again with it.

import type { ElementId } from "@paged-media/client";
import type { EditContextContribution } from "@paged-media/plugin-api";
import type { RecoveryDraft } from "@paged-media/repository";
import { draftCopyOf, type DraftCopy } from "@paged-media/helpers";

import { contextStoreOf } from "./edit-context-stack";
import type { EditorScope } from "./editor-scope";
import type { PagedEditor } from "./paged-editor";

interface OpenDraft {
  readonly context: string;
  readonly element: ElementId;
  readonly copy: DraftCopy;
}

/** The context `scope`'s document is edited in, when it keeps a copy of
 *  its draft. */
function draftOf(scope: EditorScope): OpenDraft | null {
  const { active, activeContribution } = contextStoreOf(scope).getSnapshot();
  const copy = draftCopyOf(activeContribution);
  return active && copy
    ? { context: active.type, element: active.scopeRoot, copy }
    : null;
}

/** 0 when everything the user did is in `scope`'s document, as far as a
 *  copy of the rest can be kept; else a number that each edit changes. */
export function draftRevision(scope: EditorScope): number {
  return draftOf(scope)?.copy.revision() ?? 0;
}

/** The draft of `scope`'s document with its bytes, or null: there is none,
 *  or it cannot be written out now. */
export async function takeDraft(
  scope: EditorScope,
): Promise<(Omit<RecoveryDraft, "bytes"> & { bytes: Uint8Array }) | null> {
  const draft = draftOf(scope);
  if (!draft || draft.copy.revision() === 0) return null;
  const bytes = await draft.copy.take().catch((err: unknown) => {
    console.warn("recovery: could not copy the unapplied work:", err);
    return null;
  });
  const { kind, id } = draft.element;
  return (
    bytes && {
      context: draft.context,
      element: { kind, id: String(id) },
      bytes,
    }
  );
}

/** Hear that the draft of `scope`'s document may have changed: edited,
 *  applied, discarded, or its context entered or left. */
export function onDraftChange(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const store = contextStoreOf(scope);
  let copy: DraftCopy | null = null;
  let off: { dispose(): void } | null = null;
  const follow = () => {
    const now = draftOf(scope)?.copy ?? null;
    if (now === copy) return;
    off?.dispose();
    copy = now;
    off = now?.onDidChange(listener) ?? null;
    listener();
  };
  const leave = store.subscribe(follow);
  follow();
  return () => {
    leave();
    off?.dispose();
  };
}

/** What a restore needs to enter a context: the editor on screen and its
 *  context stack, read when it is their turn (the copy opened meanwhile). */
export interface ContextDoor {
  readonly paged: Pick<PagedEditor, "client" | "registries" | "selection">;
  readonly enter: (
    contribution: EditContextContribution,
    on: ElementId,
  ) => unknown;
}

/** How long a restore waits for the module whose context it enters. */
const MODULE_WAIT_MS = 10_000;

/** The context `type` once its module has registered it. */
function untilRegistered(
  door: () => ContextDoor | null,
  type: string,
): Promise<EditContextContribution | null> {
  const find = () => door()?.paged.registries.editContexts.get(type) ?? null;
  const until = Date.now() + MODULE_WAIT_MS;
  return new Promise((resolve) => {
    const look = () => {
      const found = find();
      if (found || Date.now() >= until) resolve(found);
      else setTimeout(look, 100);
    };
    look();
  });
}

/** Enter the context the draft was made in and give it back. False when the
 *  module is not here, or could not take it. */
export async function putBackDraft(
  door: () => ContextDoor | null,
  draft: RecoveryDraft,
  bytes: Uint8Array,
): Promise<boolean> {
  const contribution = await untilRegistered(door, draft.context);
  const copy = draftCopyOf(contribution);
  const at = door();
  if (!contribution || !copy || !at) return false;
  const element = draft.element as ElementId;
  try {
    // Selected first, as a double-click does: a context whose element is
    // not the selection is left again.
    const { client, selection } = at.paged;
    const ids = await client.setElementSelection([element], "replace");
    if (ids.length === 0) return false;
    selection.setElementSelection(ids);
    selection.setElementGeometry(await client.elementGeometry(ids));
    at.enter(contribution, element);
    return await copy.restore(bytes);
  } catch (err) {
    console.warn("recovery: could not put the unapplied work back:", err);
    return false;
  }
}
