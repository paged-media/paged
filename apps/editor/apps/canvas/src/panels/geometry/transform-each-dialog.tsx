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

// WP4.4 — Object ▸ Transform ▸ Transform each… (Illustrator's dialog).
//
// Scale (H / V %), Move (H / V), Rotate (angle), Reflect X / Y, the
// reference point every object transforms about (its own box's, 9-point
// grid), and Random (each object its own amounts, from a seed the dialog
// draws when it opens). OK runs the typed command
// `paged.object.transformEach` (transform-each-plan.ts) over the
// selection the dialog opened with: ONE batch, one undo step.
// The command and the open state load with the editor, the form
// (`transform-each-form.tsx`) the first time it opens.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  Deferred,
  documentScoped,
  lazyPart,
  placed,
  scopeOf,
  useScoped,
  type CommandContribution,
  type EditorScope,
  type RouteContribution,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { objectVerbApplies } from "../../commands/object";

export const M = defineMessages("app.transformEachDialog", {
  command: "Transform each…",
  title: "Transform each",
  scale: "Scale",
  horizontal: "Horizontal",
  vertical: "Vertical",
  move: "Move",
  rotate: "Rotate",
  angle: "Angle",
  reflectX: "Reflect X",
  reflectY: "Reflect Y",
  random: "Random",
  preview: "Preview",
  ok: "Transform",
  cancel: "Cancel",
});

defineMessages("menu", {
  Transform: "Transform",
  "Transform each…": "Transform each…",
});
defineMessages("commandCategory", { Object: "Object" });

/** Opens the dialog (the menu row's command). */
export const TRANSFORM_EACH_DIALOG_COMMAND = "paged.object.transformEachDialog";

/** The addresses the dialog acts on, or null when it is closed. */
const OPEN = documentScoped("transformEachDialog", () =>
  createValueStore<readonly string[] | null>(null),
);

interface DialogState {
  selection?: { elementSelection?: readonly unknown[] } | null;
}

/** The dialog applies to a selection, at the object level. */
export const transformEachApplies = (state: unknown): boolean =>
  objectVerbApplies(state) &&
  ((state as DialogState | null)?.selection?.elementSelection?.length ?? 0) > 0;

export function openTransformEach(
  scope: EditorScope,
  targets: readonly string[],
): void {
  scope.get(OPEN).set(targets);
}

/** The dialog's command; `addressesOf` names the selection's addresses. */
export function buildTransformEachDialogCommands(
  addressesOf: (paged: unknown) => readonly string[],
): CommandContribution[] {
  return [
    {
      id: TRANSFORM_EACH_DIALOG_COMMAND,
      get title() {
        return t(M.command);
      },
      category: "Object",
      when: transformEachApplies,
      handler: (paged) => {
        const targets = addressesOf(paged);
        if (targets.length > 0) openTransformEach(scopeOf(paged), targets);
      },
    },
  ];
}

export const TRANSFORM_EACH_MENU_ITEMS: RouteContribution[] = [
  placed(TRANSFORM_EACH_DIALOG_COMMAND, { when: transformEachApplies }),
];

const TransformEachForm = lazyPart(() =>
  import("./transform-each-form").then((m) => ({
    default: m.TransformEachForm,
  })),
);

export function TransformEachDialog() {
  const store = useScoped(OPEN);
  const targets = useSyncExternalStore(store.subscribe, store.get, store.get);
  return targets ? (
    <Deferred onFailed={() => store.set(null)}>
      <TransformEachForm targets={targets} close={() => store.set(null)} />
    </Deferred>
  ) : null;
}
