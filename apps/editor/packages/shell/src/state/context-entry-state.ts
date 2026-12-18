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

// What an edit context keeps of the place it was entered from (Direct
// Layout C3; editor ADR 1256; the brief's 07.08 and R08): the selection,
// the exact camera and what the docks showed. Leaving puts them back, so
// "Return to layout" returns to the spread as it was, at its zoom, with the
// frame selected and the panels where they were; leaving an inner context
// returns into the outer one as it was when the inner one opened.
//
// Not every way out goes back. Escape, the breadcrumb (Return to layout
// among it) and the module's own exit are the user going BACK: the view
// returns. A press outside the frame, another tool and another selection
// are the user going ELSEWHERE: the camera and the selection stay where the
// user took them, and only the context's own temporary tabs close. A
// document that goes takes nothing back.

import type { Camera, ElementId } from "@paged-media/client";
import { defineMessages, t } from "@paged-media/strings";

import type { TabSnapshot } from "../layout/direct/tab-snapshot";
import type {
  DraftFailure,
  EditContextFrame,
  ExitCause,
} from "./edit-context-store";
import type { EditorScope } from "./editor-scope";
import { operationFeedbackOf } from "./operation-feedback";

/** The place a context was entered from. */
export interface ContextEntryState {
  /** The selected objects. */
  readonly selection: readonly ElementId[];
  /** The exact camera; null where no camera is mounted. */
  readonly camera: Camera | null;
  /** What the docks showed; null where they keep no temporary tabs. */
  readonly tabs: TabSnapshot | null;
}

/** Does leaving for `cause` return the camera and the selection? */
export function restoresView(cause: ExitCause): boolean {
  return cause === "escape" || cause === "breadcrumb" || cause === "module";
}

/** Does leaving for `cause` put the docks back? Every way out but the
 *  document's going. */
export function restoresTabs(cause: ExitCause): boolean {
  return cause !== "document-switch" && cause !== "document";
}

/** The entry to put back when `left` (top first) leave together: the
 *  outermost one's, which is the place before any of them opened. */
export function entryToRestore(
  left: readonly EditContextFrame[],
  saved: ReadonlyMap<string, ContextEntryState>,
): ContextEntryState | null {
  for (let i = left.length - 1; i >= 0; i--) {
    const entry = saved.get(left[i]!.id);
    if (entry) return entry;
  }
  return null;
}

/** Same objects, in the same order? */
export function sameSelection(
  a: readonly ElementId[],
  b: readonly ElementId[],
): boolean {
  if (a.length !== b.length) return false;
  const key = (id: ElementId) => {
    const x = id as unknown as { kind?: string; id?: unknown };
    return `${x.kind ?? ""}:${String(x.id)}`;
  };
  return a.every((id, i) => key(id) === key(b[i]!));
}

/** Same view? */
export function sameCamera(a: Camera, b: Camera): boolean {
  return (
    a.scale === b.scale &&
    a.tx === b.tx &&
    a.ty === b.ty &&
    (a.rotation ?? 0) === (b.rotation ?? 0)
  );
}

const M = defineMessages("shell.contextDraft", {
  apply: "apply the changes to {label}",
  copy: "save a copy of {label}",
  kept: "The draft is kept: you are still editing it.",
});

/** A draft's apply or copy that did not happen, said once (extensions ADR
 *  1116): the context stays with its draft, and the document is as it
 *  was. */
export function reportDraftFailure(
  scope: EditorScope,
  failure: DraftFailure,
): void {
  operationFeedbackOf(scope).report({
    action: t(failure.action === "apply" ? M.apply : M.copy, {
      label: failure.label,
    }),
    outcome: "recoverable-failure",
    reason: failure.reason ?? t(M.kept),
    document: "unchanged",
    source: "paged.editContext",
    channel: "toast",
  });
}
