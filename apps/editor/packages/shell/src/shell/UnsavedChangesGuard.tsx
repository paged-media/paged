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

import { needsSave } from "@paged-media/repository";
import { useEffect } from "react";
import { useDocumentMeta } from "../catalog/use-collection";
import { useDocument } from "../state/document-context";
import { useKindDocument } from "../state/documents/document-kind";
import { useContextEntered } from "../state/edit-context-stack";
import { useEditorScope } from "../state/editor-scope";
import { hasUnfinishedContext } from "../state/replace-guard";
import { useSaveState } from "../state/save-status";

/** Renderless: warn before the tab closes on an edited document.
 *
 *  The editor displayed its dirty state honestly in two places of its
 *  chrome and then never acted on it. There was no `beforeunload` handler
 *  anywhere in the app, no autosave, and no `File > Open recent`, so a
 *  closed tab took the work with it in silence.
 *
 *  `preventDefault()` plus a non-empty `returnValue` is the whole
 *  contract; browsers show their own wording and ignore ours, which is
 *  why there is no message to translate here. Registered ONLY while
 *  dirty — a permanently-installed handler makes every navigation away
 *  from a clean document prompt, which trains people to click through
 *  the dialog that is supposed to stop them.
 *
 *  This does not make the document safe, and must not be read as
 *  autosave. It buys a confirmation, nothing more. A document restored
 *  from the recovery journal and not saved since counts as unsaved
 *  (editor ADR 1204).
 *
 *  Work in an entered edit context counts too: an image's painted pixels
 *  before Apply, a cell or web text still being typed. None of it is in
 *  the document, so neither its dirty flag nor a recovery copy knows it. A
 *  context tells nobody when its work begins, so the handler is there while
 *  one is entered, and asks it. So is a cell of an application's workbook
 *  that is being typed (`DocumentKindContribution.unfinished`), and a path
 *  that is being drawn, which any open document may get (`tool-work.ts`). A document
 *  that was closed counts no more, though the engine holds it until the next
 *  takes its place. */
export function UnsavedChangesGuard() {
  const scope = useEditorScope();
  const typing = useKindDocument()?.kind.unfinished !== undefined;
  const { handle } = useDocument();
  const entered = useContextEntered() || typing || handle !== null;
  const meta = useDocumentMeta();
  const saveState = useSaveState();
  const dirty =
    (handle !== null && (meta?.dirty ?? false)) || needsSave(saveState);
  useEffect(() => {
    if (!dirty && !entered) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty && !hasUnfinishedContext(scope)) return;
      e.preventDefault();
      // Legacy Chrome still wants the assignment; the string is never shown.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, entered, scope]);
  return null;
}
