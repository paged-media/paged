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
  CommandContribution,
  MenuItemContribution,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import { PAGED_EDITOR_REDO, PAGED_EDITOR_UNDO } from "./ids";
import type { AppCommandHandlers } from "./handlers";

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

/** Edit ▸ Undo/Redo enablement while a context owns undo: its
 *  `onCanUndo` / `onCanRedo` (absent ⇒ enabled, ADR-012). The document
 *  stack answers no probe, so outside a context the items stay live. */
function undoOwnerAllows(state: unknown, which: "undo" | "redo"): boolean {
  const owner = undoOwner(state);
  if (!owner) return true;
  const probe = which === "undo" ? owner.onCanUndo : owner.onCanRedo;
  return probe ? probe.call(owner) : true;
}

/** "Undo Brush stroke" when the owning context names its next step. */
function undoOwnerLabel(state: unknown, which: "undo" | "redo"): string | null {
  const owner = undoOwner(state);
  const name = owner
    ? (which === "undo" ? owner.undoLabel : owner.redoLabel)?.call(owner)
    : null;
  if (!name) return null;
  return t(which === "undo" ? M.undoNamed : M.redoNamed, { name });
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
      handler: () => handlers.undo(),
    },
    {
      id: PAGED_EDITOR_REDO,
      title: t(M.redo),
      category: "Edit",
      handler: () => handlers.redo(),
    },
  ];
}

export const EDIT_MENU_ITEMS: MenuItemContribution[] = [
  // Edit menu
  {
    path: "Edit/Undo",
    command: PAGED_EDITOR_UNDO,
    // First in Edit whatever a bundle contributes there (paged.image's
    // selection conversions ranked above it at their own low orders).
    order: -20,
    group: "undo",
    when: (state) => undoOwnerAllows(state, "undo"),
    labelFor: (state) => undoOwnerLabel(state, "undo"),
    // Bound by useTextEditing, not the registry (see APP_KEYBINDINGS),
    // so the accelerator column needs telling.
    accelerator: "cmd+z",
  },
  {
    path: "Edit/Redo",
    command: PAGED_EDITOR_REDO,
    order: -10,
    group: "undo",
    when: (state) => undoOwnerAllows(state, "redo"),
    labelFor: (state) => undoOwnerLabel(state, "redo"),
    accelerator: "cmd+shift+z",
  },
  // Editor ADR 285 — the History panel: every step by name, click to go
  // back to one. The registry derives `paged.panel.show.<id>` for every
  // panel, which is also the palette's entry.
  {
    path: "Edit/History",
    command: "paged.panel.show.paged.history",
    order: -5,
    group: "undo",
  },
];
