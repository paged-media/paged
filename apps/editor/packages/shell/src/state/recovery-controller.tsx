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

// When the recovery journal keeps a checkpoint (editor ADR 1204):
//
//   · when editing pauses for IDLE_MS after an accepted operation;
//   · after EVERY_OPS accepted operations, even while editing goes on;
//   · when the page is hidden (it may not come back);
//   · before an edited document is replaced (the replace guard runs it).
//
// Never more often than MIN_INTERVAL_MS apart, except before a replace: a
// checkpoint writes the whole document out, in the worker, so it is not
// taken while the user is in the middle of something. Accepted operations
// are the client's own count (`editMark`: mutations, undo, redo, committed
// gestures, script results, plugin part writes). An edit to work that is not
// applied to the document yet counts as one (`recovery-draft.ts`).

import { useEffect, useEffectEvent } from "react";
import { t } from "@paged-media/strings";

import { useDocumentMeta } from "../catalog/use-collection";
import { HEADER } from "../chrome/messages";
import { useCanvasClient } from "./canvas-client-context";
import { useDocument } from "./document-context";
import {
  kindDocumentDirty,
  moduleDocumentOf,
  onKindDocument,
  type KindDocument,
} from "./documents/document-kind";
import { contextStoreOf } from "./edit-context-stack";
import { useEditorScope } from "./editor-scope";
import { purgeCheckpoints, resetEditBase, writeCheckpoint } from "./recovery";
import { draftRevision, onDraftChange } from "./recovery-draft";
import { documentDirty, setBeforeReplace } from "./replace-guard";

export const IDLE_MS = 3_000;
export const EVERY_OPS = 40;
export const MIN_INTERVAL_MS = 15_000;

/** The number of the latest change: an application's own document counts
 *  its own (editor ADR 1266), the engine the pages'. */
const markOf = (own: KindDocument | null, client: { editMark: number }) =>
  own ? own.revision : client.editMark;

/** Another document opened, or this one was saved: edits count from here. */
function startsAfresh(
  before: KindDocument | null,
  own: KindDocument | null,
): boolean {
  if (own?.key !== before?.key) return true;
  return own !== null && !kindDocumentDirty(own);
}

export function RecoveryController() {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const { handle, sourceName } = useDocument();
  const meta = useDocumentMeta();
  const docId = handle?.docId ?? null;

  const facts = useEffectEvent(() => ({
    name:
      (moduleDocumentOf(scope) ? null : meta?.documentName) ||
      sourceName ||
      t(HEADER.untitled),
    pages: moduleDocumentOf(scope) ? null : (handle?.pageCount ?? null),
  }));

  useEffect(() => {
    let own = moduleDocumentOf(scope);
    const markNow = () => markOf(own, client);
    let seen = markNow();
    let pending = 0;
    let lastWrite = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const write = (reason: "idle" | "operations" | "hidden") => {
      clear();
      pending = 0;
      lastWrite = Date.now();
      void writeCheckpoint(scope, client, { reason, ...facts() });
    };
    const schedule = () => {
      clear();
      const wait = Math.max(IDLE_MS, lastWrite + MIN_INTERVAL_MS - Date.now());
      timer = setTimeout(() => {
        timer = null;
        if (pending > 0) write("idle");
      }, wait);
    };
    const edited = () => {
      const mark = markNow();
      if (mark === seen) return;
      pending += Math.max(1, mark - seen);
      seen = mark;
      if (pending >= EVERY_OPS && Date.now() - lastWrite >= MIN_INTERVAL_MS)
        write("operations");
      else schedule();
    };
    const off = client.subscribe(edited);
    const offOwn = onKindDocument(scope, () => {
      const before = own;
      own = moduleDocumentOf(scope);
      if (startsAfresh(before, own)) {
        clear();
        pending = 0;
        seen = markNow();
      } else edited();
    });
    let draft = draftRevision(scope);
    const offDraft = onDraftChange(scope, () => {
      const now = draftRevision(scope);
      if (now === draft) return;
      draft = now;
      // Given up over a document with nothing to save: its copy goes too.
      if (now === 0)
        void documentDirty(scope, client).then((dirty) => {
          if (!dirty && draftRevision(scope) === 0)
            void purgeCheckpoints(scope);
        });
      pending += 1;
      schedule();
    });
    // A save: the work is persisted, the next checkpoint counts from here.
    const offSaved = client.onSaved(() => {
      clear();
      pending = 0;
      seen = client.editMark;
      resetEditBase(scope, client.editMark);
      // Work begun while the file was written is in neither: the copy it had
      // went with the save.
      if (contextStoreOf(scope).unsaved()) {
        pending = 1;
        schedule();
      }
    });
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && pending > 0) write("hidden");
    };
    document.addEventListener("visibilitychange", onVisibility);
    const offBefore = setBeforeReplace(scope, () =>
      writeCheckpoint(scope, client, { reason: "before-replace", ...facts() }),
    );
    return () => {
      clear();
      off();
      offOwn();
      offDraft();
      offSaved();
      offBefore();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [scope, client]);

  // Another document: its edits count from its opening.
  useEffect(() => {
    if (docId !== null) resetEditBase(scope, client.editMark);
  }, [scope, client, docId]);

  return null;
}
