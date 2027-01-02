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

// Edit menu: Undo, Redo and History.

import type {
  CommandApplicability,
  CommandContribution,
  RouteContribution,
} from "@paged-media/shell";
import { commandNeeds, historyKindOf, placed } from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import { PAGED_EDITOR_REDO, PAGED_EDITOR_UNDO } from "./ids";
import type { AppCommandHandlers } from "./handlers";
import { stepText } from "../../panels/review/history-steps";
import { documentSteps, nothingTo, type UndoStepClient } from "./undo-steps";

/** The undo hooks an active edit context may declare (ADR-012 Tier 1). */
interface UndoOwner {
  onUndo?(): boolean;
  onCanUndo?(): boolean;
  onCanRedo?(): boolean;
  undoLabel?(): string | null;
  redoLabel?(): string | null;
}

/** v66 — the edit context that owns undo right now, read off the editor
 *  handle the menu evaluates against: the active frame's type, looked up
 *  in the edit-context registry. `null` when the document stack owns it. */
function undoOwner(state: unknown): UndoOwner | null {
  const s = state as {
    editContext?: { type?: string } | null;
    registries?: { editContexts?: { get(type: string): unknown } };
  } | null;
  const type = s?.editContext?.type;
  if (!type) return null;
  const c = s?.registries?.editContexts?.get(type) as UndoOwner | undefined;
  return c?.onUndo ? c : null;
}

/** The steps of an application's own document (editor ADR 1266), where its
 *  module keeps the history; null where the engine does. */
function kindSteps(state: unknown) {
  const s = state as Partial<Parameters<typeof historyKindOf>[0]> | null;
  if (!s?.scope || !s.registries?.documentKinds) return null;
  const kind = historyKindOf({ scope: s.scope, registries: s.registries });
  return kind ? (kind.history?.() ?? { undo: {}, redo: {} }) : null;
}

/** Whether there is a step to take: while a context owns undo, its
 *  `onCanUndo` / `onCanRedo` (absent ⇒ yes, ADR-012); otherwise the
 *  document's timeline as last read. It greys the rows and the document
 *  row's buttons, never the commands: ⌘Z right after an edit runs before
 *  the timeline is read again. */
function stepApplies(which: "undo" | "redo") {
  return (state: unknown): CommandApplicability => {
    const owner = undoOwner(state);
    const probe = which === "undo" ? owner?.onCanUndo : owner?.onCanRedo;
    const own = owner ? null : kindSteps(state);
    const client = (state as { client?: UndoStepClient } | null)?.client;
    const none = owner
      ? probe?.call(owner) === false
      : own
        ? own[which] === null
        : !!client && nothingTo(client, which);
    if (!none) return { state: "here" };
    return {
      state: "disabled",
      reason: t(which === "undo" ? M.nothingToUndo : M.nothingToRedo),
    };
  };
}

/** Edit ▸ Undo and Redo, named (the Direct Layout brief's 08.02): while
 *  an edit context owns undo, its own next step ("Undo Brush stroke"), or
 *  the plain label when it names none; otherwise the document's next step
 *  ("Undo Edit image"), as the History panel names it (undo-steps.ts). */
function undoLabel(state: unknown, which: "undo" | "redo"): string | null {
  const owner = undoOwner(state);
  const name = owner
    ? (which === "undo" ? owner.undoLabel : owner.redoLabel)?.call(owner)
    : documentStepName(state, which);
  if (!name) return null;
  return t(which === "undo" ? M.undoNamed : M.redoNamed, { name });
}

/** The document's next undo or redo step by name, once read; null with
 *  none, or with no document. */
function documentStepName(
  state: unknown,
  which: "undo" | "redo",
): string | null {
  const own = kindSteps(state);
  if (own) return own[which]?.label ?? null;
  const s = state as {
    client?: UndoStepClient;
    document?: { handle?: unknown } | null;
  } | null;
  if (!s?.client || !s.document?.handle) return null;
  const step = documentSteps(s.client)[which];
  return step ? stepText(step, t) : null;
}

/** Edit ▸ Undo and Redo. */
export function editCommands(
  handlers: AppCommandHandlers,
): CommandContribution[] {
  return [
    {
      id: PAGED_EDITOR_UNDO,
      title: t(M.undo),
      category: "Edit",
      applicability: commandNeeds("file"),
      // Its row and its button follow the timeline.
      onDidChangeApplicability: handlers.onUndoStepsChange,
      handler: () => handlers.undo(),
    },
    {
      id: PAGED_EDITOR_REDO,
      title: t(M.redo),
      category: "Edit",
      applicability: commandNeeds("file"),
      handler: () => handlers.redo(),
    },
  ];
}

export const EDIT_MENU_ITEMS: RouteContribution[] = [
  // Edit menu
  placed(PAGED_EDITOR_UNDO, {
    applicability: stepApplies("undo"),
    labelFor: (state) => undoLabel(state, "undo"),
  }),
  placed(PAGED_EDITOR_REDO, {
    applicability: stepApplies("redo"),
    labelFor: (state) => undoLabel(state, "redo"),
  }),
  // Editor ADR 285 — the History panel: every step by name, click to go
  // back to one. The registry derives `paged.panel.show.<id>` for every
  // panel, which is also the palette's entry.
  placed("paged.panel.show.paged.history"),
];
