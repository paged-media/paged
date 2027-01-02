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

// The page selection (the Direct Layout brief's three concepts): the pages
// a user has picked in the Pages panel, one of three things the editor
// keeps apart.
//
//   · the viewed spread — where the camera is (current-page.ts), shown
//     with an eye;
//   · the page selection — the pages picked here, shown with a page;
//   · the object selection — the page items selected on the canvas
//     (selection-context.tsx), shown with a frame.
//
// Scrolling or moving the camera never changes the page selection, and
// picking pages never moves the object selection. A store in the editor's
// scope (like the comment focus): the Pages panel writes it, the shelf
// and the document row read it, with no provider between them. Ids are
// page ids; readers see them filtered to the open document's pages, in
// document order, so a deleted page or another document drops out
// without a write.

import { defineMessages, t } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import {
  documentScoped,
  useEditorScope,
  type EditorScope,
} from "./editor-scope";
import { useOptionalDocument } from "./document-context";
import { capitalise } from "./page-noun";
import type { PageWords } from "./page-words";

type Listener = () => void;

export const PAGE_SELECTION = defineMessages("shell.pageSelection", {
  viewed: "Viewed spread: {pages}",
  viewedShort: "Viewed spread",
  selected: "Selected pages: {pages}",
  selectedShort: "Selected pages",
  objects: "Selected objects",
  objectsOn: "Selected objects: {pages}",
  page: "page {range}",
  pages: "pages {range}",
  pageTitle: "Page {range}",
  pagesTitle: "Pages {range}",
  named: "{noun} {range}",
});

/** How a pick combines with the selection: a plain click replaces it,
 *  Shift extends it from the last pick, Cmd/Ctrl toggles one page. */
export type PagePick = "replace" | "extend" | "toggle";

interface State {
  ids: readonly string[];
  /** The page the last plain or toggling pick named: Shift extends from it. */
  anchor: string | null;
  listeners: Set<Listener>;
}

const SELECTION = documentScoped("pageSelection", (): State => ({
  ids: [],
  anchor: null,
  listeners: new Set(),
}));

const EMPTY: readonly string[] = [];

function changed(state: State, ids: readonly string[], anchor: string | null) {
  const same =
    ids.length === state.ids.length &&
    ids.every((id, i) => id === state.ids[i]);
  state.anchor = anchor;
  if (same) return;
  state.ids = ids;
  for (const l of [...state.listeners]) l();
}

/** The stored ids, unfiltered (as picked, in document order then). */
export function getPageSelection(scope: EditorScope): readonly string[] {
  return scope.get(SELECTION).ids;
}

export function subscribePageSelection(
  scope: EditorScope,
  listener: Listener,
): () => void {
  const { listeners } = scope.get(SELECTION);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Pick `id` among `order` (the document's page ids, in order). */
export function pickPage(
  scope: EditorScope,
  id: string,
  how: PagePick,
  order: readonly string[],
): void {
  const state = scope.get(SELECTION);
  const live = new Set(order);
  const kept = state.ids.filter((p) => live.has(p));
  if (how === "replace" || !live.has(id)) {
    changed(state, live.has(id) ? [id] : [], live.has(id) ? id : null);
    return;
  }
  if (how === "toggle") {
    const next = kept.includes(id)
      ? kept.filter((p) => p !== id)
      : inOrder([...kept, id], order);
    changed(state, next, id);
    return;
  }
  // Shift: the run from the anchor to this page, the anchor kept.
  const anchor =
    state.anchor !== null && live.has(state.anchor) ? state.anchor : id;
  const a = order.indexOf(anchor);
  const b = order.indexOf(id);
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  changed(state, order.slice(lo, hi + 1), anchor);
}

/** Replace the selection with `ids` (kept in `order`). */
export function setPageSelection(
  scope: EditorScope,
  ids: readonly string[],
  order: readonly string[],
): void {
  const state = scope.get(SELECTION);
  const next = inOrder(ids, order);
  changed(state, next, next[0] ?? null);
}

export function clearPageSelection(scope: EditorScope): void {
  changed(scope.get(SELECTION), EMPTY, null);
}

function inOrder(ids: readonly string[], order: readonly string[]): string[] {
  const wanted = new Set(ids);
  return order.filter((id) => wanted.has(id));
}

/** The stored selection as the open document has it: its pages only, in
 *  document order. */
export function pageSelectionIn(
  ids: readonly string[],
  order: readonly string[],
): readonly string[] {
  if (ids.length === 0) return EMPTY;
  return inOrder(ids, order);
}

/** This editor's page selection, among the open document's pages. */
export function usePageSelection(): readonly string[] {
  const scope = useEditorScope();
  const ids = useSyncExternalStore(
    (l) => subscribePageSelection(scope, l),
    () => getPageSelection(scope),
    () => EMPTY,
  );
  const order = (useOptionalDocument()?.handle?.pageIds ?? EMPTY).map(String);
  return pageSelectionIn(ids, order);
}

/** Page numbers as a range ("6–7", "3, 5–7"), 1-based in `order`. */
export function pageRange(
  ids: readonly string[],
  order: readonly string[],
): string {
  const numbers = ids
    .map((id) => order.indexOf(id) + 1)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < numbers.length;) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j]! + 1) j++;
    runs.push(j === i ? String(numbers[i]) : `${numbers[i]}–${numbers[j]}`);
    i = j + 1;
  }
  return runs.join(", ");
}

/** "page 9" or "pages 6–7", for a sentence; "Page 9", "Pages 6–7" as a
 *  title. In the document's own `words`: "Poster", "Artboards 6–7". */
export function pagesPhrase(
  ids: readonly string[],
  order: readonly string[],
  asTitle = false,
  words?: PageWords,
): string {
  const range = pageRange(ids, order);
  const one = ids.length === 1;
  if (words?.noun) {
    const name = one ? words.nameOf(ids[0]!) : null;
    if (name) return name;
    const noun = one ? words.noun.one : words.noun.other;
    return t(PAGE_SELECTION.named, {
      noun: asTitle ? capitalise(noun) : noun,
      range,
    });
  }
  const message = asTitle
    ? one
      ? PAGE_SELECTION.pageTitle
      : PAGE_SELECTION.pagesTitle
    : one
      ? PAGE_SELECTION.page
      : PAGE_SELECTION.pages;
  return t(message, { range });
}
