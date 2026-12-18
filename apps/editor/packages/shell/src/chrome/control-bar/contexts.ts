/*
 * This file is part of paged (https://paged.media).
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

// The control bar's contexts (editor ADR 1254): what the bar is FOR now,
// most specific first. The host's are `paged.layout.*`; a bundle's are its
// edit-context types. A control or group applies when one of its contexts
// is among these; the first is the bar's PRIMARY context, the one its
// pins and order are kept for.
//
//   paged.layout.empty     no document (study 09.01)
//   paged.layout.opening   a document loading (09.02)
//   paged.layout.document  a document, nothing selected (09.03)
//   paged.layout.object    page items selected (09.06 …)
//   paged.layout.locked    …all of them locked (09.12)
//   paged.layout.text      a caret or a text range (09.13 …)
//   paged.layout.cell      a table cell (09.32 …)
//   paged.layout.loaded    a story or picture held for placing (09.15)
//   paged.layout.thread    a story's out-port loaded to thread on (09.15)
//   paged.layout.tool:<id> a tool in hand other than the selection tools
//
// Qualifiers follow the context they qualify, never first (that context's
// pins and order serve them all; CB-2b):
//
//   paged.layout.caret     after text: a caret, no range (09.16)
//   paged.layout.textFrame after object: one text frame (09.13)
//   paged.layout.overset   after textFrame: its story runs past it (09.14)

import { useEffect, useState, useSyncExternalStore } from "react";

import { activeScopeContext } from "../../registries/context-bar";
import { useObjectModel } from "../../catalog/object-model";
import { useOptionalContentSelection } from "../../state/content-selection-context";
import { useOptionalDocument } from "../../state/document-context";
import { useEditorScope } from "../../state/editor-scope";
import { useOptionalPaged } from "../../state/paged-editor";
import {
  onPlacementArmedChange,
  placementArmed,
} from "../../state/pending-placement";
import { useOptionalSelection } from "../../state/selection-context";
import { useOptionalTableSelection } from "../../state/table-selection-context";
import { useOptionalThreading } from "../../state/threading-context";
import { useOptionalTool } from "../../state/tool-context";

export const LAYOUT_CONTEXT = "paged.layout.";

export const BAR_CONTEXT = {
  empty: "paged.layout.empty",
  opening: "paged.layout.opening",
  document: "paged.layout.document",
  object: "paged.layout.object",
  locked: "paged.layout.locked",
  text: "paged.layout.text",
  cell: "paged.layout.cell",
  loaded: "paged.layout.loaded",
  thread: "paged.layout.thread",
  caret: "paged.layout.caret",
  textFrame: "paged.layout.textFrame",
  overset: "paged.layout.overset",
} as const;

/** The context of a tool in hand. */
export const toolContext = (toolId: string): string =>
  `${LAYOUT_CONTEXT}tool:${toolId}`;

/** The selection tools: in hand, they add no tool context. */
const SELECTION_TOOLS = new Set([
  "select",
  "directSelect",
  "paged.tool.select",
  "paged.tool.directSelect",
]);

export interface BarContextInput {
  documentOpen: boolean;
  loading: boolean;
  /** Page items selected. */
  elements: number;
  lockedElements: number;
  text: boolean;
  cell: boolean;
  loaded: boolean;
  tool: string | null;
  editContext: string | null;
  /** The text selection is a caret (no range). */
  caret?: boolean;
  /** One text frame selected; `overset` when its story runs past it. */
  textFrame?: boolean;
  overset?: boolean;
  /** A story's out-port is loaded to thread on. */
  thread?: boolean;
}

export interface BarContexts {
  /** Most specific first. */
  readonly contexts: readonly string[];
  /** The first: the one pins and order are kept for. */
  readonly primary: string;
  readonly selectionCount: number;
  readonly editContext: string | null;
}

/** The bar's contexts, from the editor's state. Pure. */
export function resolveBarContexts(input: BarContextInput): BarContexts {
  const out: string[] = [];
  if (input.editContext) out.push(input.editContext);
  if (input.loading) out.push(BAR_CONTEXT.opening);
  else if (!input.documentOpen) out.push(BAR_CONTEXT.empty);
  else if (input.thread) {
    // A loaded thread is the bar's whole business; Pages stays, so the
    // user can go to the page the story continues on (09.15).
    out.push(BAR_CONTEXT.thread, BAR_CONTEXT.document);
  } else {
    if (input.loaded) out.push(BAR_CONTEXT.loaded);
    if (input.cell) out.push(BAR_CONTEXT.cell);
    if (input.text) out.push(BAR_CONTEXT.text);
    if (input.text && input.caret) out.push(BAR_CONTEXT.caret);
    if (!input.text && !input.cell && input.elements > 0) {
      if (input.lockedElements === input.elements) out.push(BAR_CONTEXT.locked);
      out.push(BAR_CONTEXT.object);
      if (input.textFrame && input.elements === 1) {
        out.push(BAR_CONTEXT.textFrame);
        if (input.overset) out.push(BAR_CONTEXT.overset);
      }
    }
    if (input.tool && !SELECTION_TOOLS.has(input.tool))
      out.push(toolContext(input.tool));
    if (!input.text && !input.cell && input.elements === 0)
      out.push(BAR_CONTEXT.document);
  }
  // A tool in hand over a selection still has its context; with neither,
  // the document's.
  if (out.length === 0) out.push(BAR_CONTEXT.document);
  return {
    contexts: out,
    primary: out[0]!,
    selectionCount: input.text || input.cell ? 0 : input.elements,
    editContext: input.editContext,
  };
}

/** Whether a placement is armed, followed. */
function usePlacementArmed(): boolean {
  const scope = useEditorScope();
  return useSyncExternalStore(
    (listener) => onPlacementArmedChange(scope, listener),
    () => placementArmed(scope),
    () => false,
  );
}

/** How many of the selected items are locked (read through the object
 *  model, once per selection and document change). */
function useLockedCount(): number {
  const model = useObjectModel();
  const selection = useOptionalSelection();
  const ids = selection?.elementSelection ?? [];
  const key = JSON.stringify(ids);
  const [read, setRead] = useState<{ key: string; count: number }>({
    key: "",
    count: 0,
  });
  useEffect(() => {
    const list = JSON.parse(key) as Parameters<
      NonNullable<typeof model>["addressOf"]
    >[0][];
    if (!model || list.length === 0) return;
    let live = true;
    const count = () =>
      void Promise.all(
        list.map((id) =>
          model.objects
            .get(model.addressOf(id), "elementLocked")
            .then((r) => r.kind === "value" && r.value === true)
            .catch(() => false),
        ),
      ).then((flags) => {
        if (live) setRead({ key, count: flags.filter(Boolean).length });
      });
    count();
    const off = model.objects.onDidChange(() => count());
    return () => {
      live = false;
      off.dispose();
    };
  }, [model, key]);
  return read.key === key ? read.count : 0;
}

/** The bar's contexts now. */
export function useBarContexts(): BarContexts {
  const paged = useOptionalPaged();
  const doc = useOptionalDocument();
  const selection = useOptionalSelection();
  const content = useOptionalContentSelection();
  const table = useOptionalTableSelection();
  const tool = useOptionalTool();
  const loaded = usePlacementArmed();
  const locked = useLockedCount();
  const threading = useOptionalThreading();
  const ids = selection?.elementSelection ?? [];
  const frame =
    ids.length === 1 && (ids[0] as { kind?: string }).kind === "textFrame"
      ? String((ids[0] as { id?: unknown }).id)
      : null;
  const sel = content?.contentSelection ?? null;
  return resolveBarContexts({
    caret: !!sel && sel.start === sel.end,
    textFrame: frame !== null,
    overset: frame !== null && !!threading?.isOverset(frame),
    thread: !!threading?.loaded,
    documentOpen: !!doc?.handle,
    loading: !!doc?.loading,
    elements: selection?.elementSelection.length ?? 0,
    lockedElements: locked,
    text: !!content?.contentSelection,
    cell: !!table?.cell,
    loaded,
    tool: tool?.effectiveTool ?? null,
    editContext: activeScopeContext(paged),
  });
}
