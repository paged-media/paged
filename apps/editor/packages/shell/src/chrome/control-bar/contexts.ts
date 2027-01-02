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
//   paged.layout.field     …in a template field's text, in a session that
//                          fills the template (09.76; after `text`, never
//                          first, so the text bar keeps its pins and order)
//   paged.layout.cell      a caret or text in a table cell (09.21)
//   paged.layout.cellRange table cells selected as cells, one or a range
//                          (09.22): their appearance, not their text
//   paged.layout.loaded    a story or picture held for placing (09.15)
//   paged.layout.thread    a story's out-port loaded to thread on (09.15)
//   paged.layout.tool:<id> a tool in hand other than the selection tools
//   paged.layout.newObjects nothing selected in an application one draws in
//                          (editor ADR 1269): what the next object wears
//
// After `object` come its qualifiers, never first (the object bar's pins
// and order serve them all): what the one selected item is, for the
// controls that only it has (CB-2a).
//
//   paged.layout.rotated   one item, turned (09.07)
//   paged.layout.group     one group (09.09)
//   paged.layout.nested    an item inside an entered group (09.10)
//   paged.layout.picture   one frame showing a picture (09.23)
//   paged.layout.textFrame one text frame, as an object (09.27)
//   paged.layout.overset   one text frame whose story runs past it (09.14)
//
// Other qualifiers follow the context they qualify the same way (CB-2b):
//
//   paged.layout.caret     after text: a caret, no range (09.16)
//
// Last comes the workspace's task, a workflow mode other than Design, also
// never first: the selection's bar keeps its pins and order in every
// workspace, and the mode's controls join it (Direct Layout: Content 09.58,
// Data 09.65–09.66, Review 09.62).
//
//   paged.layout.mode:<id> the workflow mode `<id>` (content, data, review…)
//
// The workspace's context keeps its own arrangement (pins and order) beside
// the primary's: Customize offers both.
//
// Text selected with the Type tool in hand adds no tool context: the bar is
// the text's. An application's pages (editor ADR 1267) have their module's
// controls where a layout has its document's.
//
// Inside an edit context whose module brought a strip through the older
// group door (ADR 298: the strip was the whole toolbar there, its type
// controls included), a caret adds no `text` context: the strip is the one
// text bar (Word's Home group, Direct Layout 09.60).

import { useEffect, useState, useSyncExternalStore } from "react";
import { changesTheDocument } from "@paged-media/client";

import { activeScopeContext } from "../../registries/context-bar";
import { useObjectModel } from "../../catalog/object-model";
import { useOptionalCanvasClient } from "../../state/canvas-client-context";
import { useOptionalContentSelection } from "../../state/content-selection-context";
import { useOptionalDocument } from "../../state/document-context";
import {
  applicationOf,
  keepsKindFiles,
  useModuleDocument,
} from "../../state/documents/document-kind";
import { useContextStays } from "../../state/edit-context-stack";
import { useEditorScope } from "../../state/editor-scope";
import { useOptionalPaged } from "../../state/paged-editor";
import {
  onPlacementArmedChange,
  placementArmed,
} from "../../state/pending-placement";
import { useOptionalSelection } from "../../state/selection-context";
import { useSessionRole } from "../../state/session-role";
import { useOptionalTableSelection } from "../../state/table-selection-context";
import { useOptionalThreading } from "../../state/threading-context";
import { TEXT_TOOL_ID, useOptionalTool } from "../../state/tool-context";
import { useFrameFlow } from "./frame-flow";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useOptionalWorkflowMode } from "../../state/workflow-mode-context";

export const LAYOUT_CONTEXT = "paged.layout.";

export const BAR_CONTEXT = {
  empty: "paged.layout.empty",
  own: "paged.layout.own",
  opening: "paged.layout.opening",
  document: "paged.layout.document",
  object: "paged.layout.object",
  locked: "paged.layout.locked",
  text: "paged.layout.text",
  cell: "paged.layout.cell",
  cellRange: "paged.layout.cellRange",
  loaded: "paged.layout.loaded",
  rotated: "paged.layout.rotated",
  group: "paged.layout.group",
  nested: "paged.layout.nested",
  picture: "paged.layout.picture",
  textFrame: "paged.layout.textFrame",
  overset: "paged.layout.overset",
  caret: "paged.layout.caret",
  thread: "paged.layout.thread",
  field: "paged.layout.field",
  newObjects: "paged.layout.newObjects",
} as const;

/** The object bar's qualifiers, in the order they follow `object`. */
const OBJECT_QUALIFIERS = [
  "rotated",
  "group",
  "nested",
  "picture",
  "textFrame",
] as const;

/** The context of a workflow mode other than Design (it is always last). */
export const modeContext = (mode: string): string =>
  `${LAYOUT_CONTEXT}mode:${mode}`;

/** The workflow mode whose bar is the selection's alone. */
const DEFAULT_MODE = "design";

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
  /** One item, turned. */
  rotated?: boolean;
  /** One group. */
  group?: boolean;
  /** The selection is inside an entered group. */
  nested?: boolean;
  /** One frame showing a picture. */
  picture?: boolean;
  /** One text frame. */
  textFrame?: boolean;
  /** The caret is in a template field's text and the session fills the
   *  template (a filler or a viewer): the copy editor's bar (09.76). */
  field?: boolean;
  /** The one text frame's story runs past it. */
  overset?: boolean;
  /** The text selection is a caret (no range). */
  caret?: boolean;
  /** A story's out-port is loaded to thread on. */
  thread?: boolean;
  /** The workflow mode (the workspace's task); Design adds no context. */
  mode?: string | null;
  /** The edit context has a strip through the older group door (ADR 298):
   *  that strip was the whole toolbar of its context, its type controls
   *  included, so a caret there adds no host text context. */
  moduleStrip?: boolean;
  /** An application's own document is open (editor ADR 1266): it has no
   *  pages, so its module's context is the whole bar. */
  own?: boolean;
  /** The pages are an application's document (editor ADR 1267): a layout's
   *  controls for its pages, its new frames and its proof are not its. */
  ofKind?: boolean;
  /** …and the application is one to draw in: with nothing selected the bar
   *  has the new objects' paint. */
  newObjects?: boolean;
  /** The document is what its context edits (editor ADR 1268): there is no
   *  page or frame to speak of, so the bar is the module's context and the
   *  tool in hand. */
  stays?: boolean;
}

export interface BarContexts {
  /** Most specific first. */
  readonly contexts: readonly string[];
  /** The first: the one pins and order are kept for. */
  readonly primary: string;
  /** The workspace's context, when a workflow mode other than Design adds
   *  one: its controls keep their own pins and order beside the
   *  primary's. */
  readonly mode: string | null;
  readonly selectionCount: number;
  readonly editContext: string | null;
}

/** The bar's contexts, from the editor's state. Pure. */
export function resolveBarContexts(input: BarContextInput): BarContexts {
  const out: string[] = [];
  if (input.editContext) out.push(input.editContext);
  if (input.loading) out.push(BAR_CONTEXT.opening);
  else if (input.own) {
    // Its module's context, above, is the whole bar; while the module has
    // none (its pages before they are printed), nothing is.
    if (!input.editContext) out.push(BAR_CONTEXT.own);
  } else if (input.stays && input.editContext) {
    if (input.tool && !SELECTION_TOOLS.has(input.tool))
      out.push(toolContext(input.tool));
  } else if (!input.documentOpen) out.push(BAR_CONTEXT.empty);
  else if (input.thread) {
    // A loaded thread is the bar's whole business; Pages stays, so the
    // user can go to the page the story continues on (09.15).
    out.push(BAR_CONTEXT.thread, BAR_CONTEXT.document);
  } else {
    if (input.loaded) out.push(BAR_CONTEXT.loaded);
    // Cells selected as cells show their appearance in place of the
    // character controls (09.22); a caret in a cell is the text's (09.21).
    if (input.cell)
      out.push(input.text ? BAR_CONTEXT.cell : BAR_CONTEXT.cellRange);
    // Inside a context whose module brought its own strip (Word's Home
    // group, 09.60), the strip is the one text bar there: no text
    // context, so no caret's (Next text) either.
    if (input.text && !(input.editContext && input.moduleStrip)) {
      out.push(BAR_CONTEXT.text);
      if (input.field) out.push(BAR_CONTEXT.field);
      if (input.caret) out.push(BAR_CONTEXT.caret);
    }
    if (!input.text && !input.cell && input.elements > 0) {
      if (input.lockedElements === input.elements) out.push(BAR_CONTEXT.locked);
      out.push(BAR_CONTEXT.object);
      for (const q of OBJECT_QUALIFIERS) if (input[q]) out.push(BAR_CONTEXT[q]);
      if (input.textFrame && input.overset) out.push(BAR_CONTEXT.overset);
    }
    const typing =
      input.tool === TEXT_TOOL_ID && (input.text || input.ofKind === true);
    if (input.tool && !SELECTION_TOOLS.has(input.tool) && !typing)
      out.push(toolContext(input.tool));
    if (!input.text && !input.cell && input.elements === 0) {
      if (!input.ofKind) out.push(BAR_CONTEXT.document);
      else if (input.newObjects) out.push(BAR_CONTEXT.newObjects);
    }
  }
  // A tool in hand over a selection still has its context; with neither,
  // the document's.
  if (out.length === 0)
    out.push(input.ofKind ? BAR_CONTEXT.own : BAR_CONTEXT.document);
  // The workspace's task joins whatever the bar is for, never first.
  const mode =
    input.mode && input.mode !== DEFAULT_MODE && input.documentOpen
      ? modeContext(input.mode)
      : null;
  if (mode) out.push(mode);
  return {
    contexts: out,
    primary: out[0]!,
    mode,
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

/** How many of the selected items are locked, by the engine's lock facts
 *  (their own lock, their group's, their layer's, a master's or the
 *  session role's; study 09.12), else by their own `elementLocked`. Read
 *  once per selection and document change. */
function useLockedCount(): number {
  const model = useObjectModel();
  const client = useOptionalCanvasClient();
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
    const ownLock = (id: (typeof list)[number]) =>
      model.objects
        .get(model.addressOf(id), "elementLocked")
        .then((r) => r.kind === "value" && r.value === true)
        .catch(() => false);
    const locked = (id: (typeof list)[number]) =>
      client
        ? client
            .explain(id, { aspect: "overview" })
            .then((e) => e.lock.locked)
            .catch(() => ownLock(id))
        : ownLock(id);
    const count = () =>
      void Promise.all(list.map(locked)).then((flags) => {
        if (live) setRead({ key, count: flags.filter(Boolean).length });
      });
    count();
    const off = model.objects.onDidChange(() => count());
    return () => {
      live = false;
      off.dispose();
    };
  }, [model, client, key]);
  return read.key === key ? read.count : 0;
}

/** Whether an item transform turns the item (a mirror alone does not). */
export function turned(m: readonly number[] | null): boolean {
  if (!m) return false;
  const [a, b, c, d] = m as [number, number, number, number];
  const mirrored = a * d - b * c < 0;
  const angle = Math.atan2(mirrored ? -b : b, mirrored ? -a : a);
  return Math.abs(angle) > 1e-6;
}

/** Whether the caret is in a template field's text in a session that
 *  fills the template (09.76): the field's own story or one of the further
 *  places its value goes to (engine ADR 1399). Read again on every change
 *  to the document. */
function useCaretInField(): boolean {
  const client = useOptionalCanvasClient();
  const content = useOptionalContentSelection();
  const role = useSessionRole();
  const story = content?.contentSelection?.storyId ?? null;
  const fills = role === "filler" || role === "viewer";
  const [read, setRead] = useState<{ story: string; field: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!client || !story || !fills) return;
    let live = true;
    const check = () =>
      void client.templateFields().then(
        (rows) => {
          if (!live) return;
          const field = rows.some(
            (r) =>
              r.storyId === story ||
              (r.targets ?? []).some((t) => t.storyId === story),
          );
          setRead({ story, field });
        },
        () => {},
      );
    check();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) check();
    });
    return () => {
      live = false;
      off();
    };
  }, [client, story, fills]);
  return fills && read !== null && read.story === story && read.field;
}

/** What the one selected item is (the object bar's qualifiers). */
function useObjectQualifiers(): Pick<
  BarContextInput,
  (typeof OBJECT_QUALIFIERS)[number]
> {
  const selection = useOptionalSelection();
  const ids = selection?.elementSelection ?? [];
  const nested = ids.length > 0 && (selection?.activeGroupPath.length ?? 0) > 0;
  if (ids.length !== 1) return { nested };
  const id = ids[0]!;
  const kind = (id as unknown as { kind?: string }).kind;
  const geometry = selection?.elementGeometry.find(
    (g) => JSON.stringify(g.id) === JSON.stringify(id),
  );
  return {
    rotated: turned(geometry?.itemTransform ?? null),
    group: kind === "group",
    nested,
    picture: geometry?.hasImage === true,
    textFrame: kind === "textFrame",
  };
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
  const qualifiers = useObjectQualifiers();
  const field = useCaretInField();
  const threading = useOptionalThreading();
  const ids = selection?.elementSelection ?? [];
  const flow = useFrameFlow(
    qualifiers.textFrame && ids.length === 1 ? ids[0]! : null,
  );
  const sel = content?.contentSelection ?? null;
  const mode = useOptionalWorkflowMode()?.mode ?? null;
  const editContext = activeScopeContext(paged);
  const own = useModuleDocument();
  const scope = useEditorScope();
  const ofKind = keepsKindFiles(scope);
  const stays = useContextStays();
  const strips = useRegistryView(useRegistries().controlBarGroups);
  return resolveBarContexts({
    ...qualifiers,
    field,
    overset: flow?.overset === true,
    caret: !!sel && sel.start === sel.end,
    thread: !!threading?.loaded,
    mode,
    documentOpen: !!doc?.handle,
    own: own !== null,
    ofKind,
    newObjects: applicationOf(scope)?.newObjects === true,
    stays,
    loading: !!doc?.loading,
    elements: selection?.elementSelection.length ?? 0,
    lockedElements: locked,
    text: !!content?.contentSelection,
    cell: !!table?.cell,
    loaded,
    tool: tool?.effectiveTool ?? null,
    editContext,
    moduleStrip: strips.forContext(editContext).length > 0,
  });
}
