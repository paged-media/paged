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

// Editor ADR 303 — Find & Replace, the views: the Find & Replace dialog
// (modeless, like Word's and InDesign's Find/Change: the document stays
// editable behind it), the Go To dialog, and the Find results panel (the
// Navigation pane's Results tab: every hit with its context; a click takes
// the user to it and selects it). All three read and write the editor's
// one find store (find-state.ts), so a search typed in the panel is the
// dialog's search too.

import { useSyncExternalStore } from "react";

import {
  lazyPart,
  useEditorScope,
  useOptionalPaged,
  type EditorScope,
  type PagedEditor,
  Deferred,
  useWarm,
} from "@paged-media/shell";

import { pageDoorsOf } from "../plugins/plugin-pages";
import { type CaretRange } from "./find-model";
import {
  findStoreOf,
  patchFind,
  type FindDeps,
  type FindState,
} from "./find-state";

/** The find actions' editor half, over a mounted editor. */
export function findDepsOf(paged: PagedEditor, scope: EditorScope): FindDeps {
  return {
    client: paged.client,
    selection: () => {
      const sel = paged.contentSelection.contentSelectionRef.current;
      return sel && !sel.cell ? sel : null;
    },
    async reveal(range: CaretRange) {
      const ok = await pageDoorsOf(scope).text.revealText(range, true);
      // No canvas (a panel test) or not laid out: select it anyway, so the
      // selection is where the find went.
      if (!ok) paged.contentSelection.setContentSelection({ ...range });
      return true;
    },
  };
}

export function useFind(): {
  state: FindState;
  store: ReturnType<typeof findStoreOf>;
  deps: FindDeps | null;
  paged: PagedEditor | null;
  scope: EditorScope;
} {
  const scope = useEditorScope();
  const paged = useOptionalPaged();
  const store = findStoreOf(scope);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return {
    state,
    store,
    deps: paged ? findDepsOf(paged, scope) : null,
    paged,
    scope,
  };
}

const loadFindReplaceForm = () => import("./find-form");

const FindReplaceForm = lazyPart(loadFindReplaceForm);

/** The Find & Replace dialog, while the store says it is open. */
export function FindReplaceDialog() {
  const { state, store } = useFind();
  useWarm(loadFindReplaceForm);
  // The boundary is there from the first paint, so opening the review (a
  // transition) keeps the form on screen until the review has loaded.
  return state.dialog ? (
    <Deferred onFailed={() => patchFind(store, { dialog: false })}>
      <FindReplaceForm />
    </Deferred>
  ) : null;
}

const loadGoToForm = () => import("./go-to-form");

const GoToForm = lazyPart(loadGoToForm);

/** The Go To dialog (a page number), while the store says it is open. */
export function GoToDialog() {
  const { state, store } = useFind();
  useWarm(loadGoToForm);
  return state.goTo ? (
    <Deferred onFailed={() => patchFind(store, { goTo: false })}>
      <GoToForm />
    </Deferred>
  ) : null;
}

/** The Navigation pane's Results tab (find-results.tsx, loaded when first
 *  shown). */
export const FIND_RESULTS_PANEL = "paged.find-results";
