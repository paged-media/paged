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

// Object ▸ Add constraint… and the canvas context menu's row (editor ADR
// 1233): a constraint made from the selection. The dialog offers the kinds
// the selection can take, each with its one parameter, and says what a
// constraint is — a rule Paged checks, never one it enforces. Adding it is
// one document change (one undo step, the document label). The first
// selected item of an alignment is its key object (D-07).

import { REFUSAL } from "@paged-media/panel-kit";
import { useSyncExternalStore } from "react";

import type { ElementId } from "@paged-media/client";
import {
  commandNeeds,
  createValueStore,
  placed,
  documentScoped,
  scopeOf,
  useScoped,
  whenNeeds,
  type CommandContribution,
  type EditorScope,
  type PagedEditor,
  type RouteContribution,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import {
  constraintsMutation,
  constraintsOfMeta,
  MAX_CONSTRAINTS,
  newConstraintId,
  type Constraint,
} from "./model";

export const PAGED_OBJECT_ADD_CONSTRAINT = "paged.object.addConstraint";

export const M = defineMessages("app.addConstraint", {
  command: "Add constraint…",
  title: "Add constraint",
  forItems:
    "{count, plural, one {For the selected item} other {For the # selected items; the first is the key object}}",
  kind: "Constraint",
  edge: "Edge",
  margin: "Margin",
  axis: "Direction",
  across: "Across",
  down: "Down",
  lines: "Lines",
  gap: "Gap",
  note: "Paged checks this rule as you work and suggests fixes when it does not hold. It never moves anything by itself.",
  cancel: "Cancel",
  add: "Add",
  added: "Constraint added: {title}",
  addAction: "add the constraint",
  tooMany: "the document already keeps {max} constraints",
});

export interface Draft {
  members: ElementId[];
}

export const OPEN = documentScoped("addConstraintDialog", () =>
  createValueStore<Draft | null>(null),
);

/** The members `scope`'s Add constraint dialog is open for, or null. */
export function addConstraintDraftOf(scope: EditorScope): ElementId[] | null {
  return scope.get(OPEN).get()?.members ?? null;
}

/** Open `scope`'s Add constraint dialog for `members`. */
export function openAddConstraint(
  scope: EditorScope,
  members: readonly ElementId[],
): void {
  if (members.length === 0) return;
  scope.get(OPEN).set({ members: [...members] });
}

/** Add `constraint` to the document's constraints: one undo step. */
export async function addConstraint(
  paged: Pick<PagedEditor, "client">,
  draft: Omit<Constraint, "id">,
): Promise<
  { ok: true; constraint: Constraint } | { ok: false; reason: string }
> {
  const existing = constraintsOfMeta(await paged.client.documentMeta());
  if (existing.length >= MAX_CONSTRAINTS)
    return { ok: false, reason: t(M.tooMany, { max: MAX_CONSTRAINTS }) };
  const constraint: Constraint = {
    ...draft,
    id: newConstraintId(new Set(existing.map((c) => c.id))),
  };
  const reply = await paged.client.mutate(
    constraintsMutation([...existing, constraint]),
  );
  return reply.kind === "mutationApplied"
    ? { ok: true, constraint }
    : { ok: false, reason: t(REFUSAL.notMade) };
}

/** Remove the constraint `id`: one undo step. */
export async function removeConstraint(
  paged: Pick<PagedEditor, "client">,
  id: string,
): Promise<boolean> {
  const existing = constraintsOfMeta(await paged.client.documentMeta());
  const next = existing.filter((c) => c.id !== id);
  if (next.length === existing.length) return false;
  const reply = await paged.client.mutate(constraintsMutation(next));
  return reply.kind === "mutationApplied";
}

export const ADD_CONSTRAINT_COMMAND: CommandContribution = {
  id: PAGED_OBJECT_ADD_CONSTRAINT,
  get title() {
    return t(M.command);
  },
  category: "Object",
  when: whenNeeds("document", "noText", "selection"),
  applicability: commandNeeds("document", "noText", "selection"),
  handler: (paged) => {
    const editor = paged as PagedEditor;
    openAddConstraint(scopeOf(paged), editor.selection.elementSelection);
  },
};

/** Object ▸ Add constraint…, after the lock and hide band. */
export const CONSTRAINT_MENU_ITEMS: RouteContribution[] = [
  placed(PAGED_OBJECT_ADD_CONSTRAINT),
];

defineMessages("menu", {
  "Add constraint…": "Add constraint…",
});

const loadAddConstraintForm = () => import("./add-constraint-form");
const AddConstraintForm = lazyPart(loadAddConstraintForm);

export function AddConstraintDialog() {
  const store = useScoped(OPEN);
  const draft = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadAddConstraintForm);
  return draft ? (
    <Deferred onFailed={() => store.set(null)}>
      <AddConstraintForm draft={draft} />
    </Deferred>
  ) : null;
}
