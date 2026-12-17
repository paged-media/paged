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

import { useEffect } from "react";
import { useDocumentMeta } from "../catalog/use-collection";
import { useSaveState } from "../state/save-status";

/** Renderless: warn before the tab closes on an edited document.
 *
 *  The editor displayed its dirty state honestly in two places — the
 *  mode bar's "Edited — not saved" and the doc title bar's "Edited" —
 *  and then never acted on it. There was no `beforeunload` handler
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
 *  (editor ADR 1204). */
export function UnsavedChangesGuard() {
  const meta = useDocumentMeta();
  const saveState = useSaveState();
  const dirty =
    (meta?.dirty ?? false) ||
    (saveState.document?.origin.kind === "recovered" &&
      saveState.saved === null);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Legacy Chrome still wants the assignment; the string is never shown.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
  return null;
}
