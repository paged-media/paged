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

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from "react";

import type { ElementGeometryItem, ElementId } from "@paged-media/client";

import { useOptionalTool, SELECT_TOOL_ID, TEXT_TOOL_ID } from "./tool-context";
import { useOptionalCanvasClient } from "./canvas-client-context";
import { useOptionalDocument } from "./document-context";
import {
  documentState,
  useDocumentScope,
  useDocumentState,
} from "./document-state";
import type { EditorScope } from "./editor-scope";
import { followScriptSelection } from "./script-selection";
import { createLiveGeometry, LiveGeometryContext } from "./live-geometry";
import {
  learnSpreadPages,
  mergeSpreadPages,
  NO_SPREAD_PAGES,
  placeOnPages,
  probeSpreadPages,
  unplacedSpreads,
  type SpreadPages,
} from "./spread-pages";
import type { ToolId } from "../registries/tool";
import type { PathEditSession } from "./path-edit-session";

export type ActiveTool = "select" | "text";

// Concept 1 — `activeTool` is now a facade over the ToolContext stack.
// The four legacy consumers (canvas-panel, ViewportCanvas, path-edit,
// tools-panel) still read the scalar union; these helpers translate
// between it and the richer `ToolId`. Only the two built-in tools map;
// any other effective tool reports "select" until those consumers
// migrate to `ToolId`.
//
// Direct Selection reports "select" ON PURPOSE, not by fallthrough: it
// is the Selection tool's pointer path (a click selects what is under
// it) plus path-edit mode, which `usePathEditMode` keeps on while the
// tool is in hand. Everything it adds hangs off `pathEditMode`, so the
// canvas needs no third scalar for it.
function legacyToolFor(id: ToolId): ActiveTool {
  return id === TEXT_TOOL_ID ? "text" : "select";
}
function toolIdForLegacy(t: ActiveTool): ToolId {
  return t === "text" ? TEXT_TOOL_ID : SELECT_TOOL_ID;
}

interface SelectionContextValue {
  /** Currently-selected page items (text frames, rectangles, …). */
  elementSelection: ElementId[];
  setElementSelection: (ids: ElementId[]) => void;

  /** Oriented bounds + transform for every selected element. The
   * overlay multiplies bounds by the transform to draw chrome
   * without re-deriving the math in TS. */
  elementGeometry: ElementGeometryItem[];
  setElementGeometry: (items: ElementGeometryItem[]) => void;

  /** `elementGeometry` with every PASTEBOARD item (no page: its centre
   * is off every page, so the engine answers it in spread space) placed
   * on the nearest page of its spread, in that page's space — which runs
   * past the page's edges. What the chrome draws and the canvas's
   * gestures speak; see `spread-pages`. An item no page can be found for
   * stays pageless. */
  placedGeometry: ElementGeometryItem[];

  /** Active mode: select = element gestures, text = caret/typing. */
  activeTool: ActiveTool;
  setActiveTool: (tool: ActiveTool) => void;

  /** Step 5c — path-edit mode. While `true`, the path-edit overlay
   * renders anchor + handle dots on the selected polygon and the
   * pointer routes hits through `hit_path_anchor` instead of the
   * default frame hit. Enter on a single Polygon enters; Escape
   * exits. The mode auto-exits when the selection clears or the
   * active tool changes. */
  pathEditMode: boolean;
  setPathEditMode: (enabled: boolean) => void;

  /** The anchors selected inside the path-edit target, as flat indices
   * into its anchor table, ascending. Empty when none is. A drag moves
   * all of them, the arrow keys nudge them, Delete / Backspace removes
   * them. Written by the path-edit session (the machine owns WHICH
   * anchors a press or a marquee selects); cleared on path-edit exit
   * and when the target changes. */
  selectedAnchors: readonly number[];
  setSelectedAnchors: (indices: readonly number[]) => void;

  /** Track J — the single-anchor view of `selectedAnchors`, kept for
   * readers written when one anchor was all there was: the selected
   * anchor's flat index when EXACTLY one is selected, else `null`.
   * The setter replaces the whole set with that one anchor (or none). */
  selectedAnchorIndex: number | null;
  setSelectedAnchorIndex: (index: number | null) => void;

  /** The live direct-editing session for the path-edit target, or
   * `null` outside path-edit mode. The overlay draws its view and the
   * canvas routes pointer + key input to it; see `path-edit-session`. */
  pathEditSession: PathEditSession | null;
  setPathEditSession: (session: PathEditSession | null) => void;

  /** Track L — the group the user has "entered" via double-click.
   * `null` when no group is active (default — single-click selects
   * the outermost group containing the hit). When set, single-click
   * scopes to the group's leaves and Escape exits. The held value
   * is the group's `self_id`, not an `ElementId`, because the only
   * place the value gets compared is the canvas-panel's onHit
   * handler — keeping it as a plain string sidesteps cross-package
   * ElementId imports for state-only consumers. */
  activeGroup: string | null;
  /** Enter `groupId` (null leaves every group). `chain` is the hit's
   *  group chain, outermost first, when the caller has it: the entered
   *  path is its prefix up to `groupId`. */
  setActiveGroup: (groupId: string | null, chain?: readonly string[]) => void;
  /** The entered groups, outermost first, ending at `activeGroup` (empty
   *  when none is): the breadcrumb's group levels (editor ADR 1214). */
  activeGroupPath: readonly string[];
}

/** The entered path after entering `groupId`: the prefix of `chain` (else
 *  of the previous path) up to it, else the group alone. */
export function groupPathFor(
  groupId: string | null,
  chain: readonly string[] | undefined,
  previous: readonly string[],
): readonly string[] {
  if (groupId === null) return NO_GROUPS;
  const inChain = chain ? chain.indexOf(groupId) : -1;
  if (chain && inChain >= 0) return chain.slice(0, inChain + 1);
  const inPrevious = previous.indexOf(groupId);
  if (inPrevious >= 0) return previous.slice(0, inPrevious + 1);
  return [groupId];
}

const NO_GROUPS: readonly string[] = [];

const Context = createContext<SelectionContextValue | null>(null);

const NO_ANCHORS: readonly number[] = [];

function sameIndices(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

const NO_ELEMENTS: ElementId[] = [];
const NO_GEOMETRY: ElementGeometryItem[] = [];

// One of each per open document (editor ADR 1250, rows 18, 25 and 27).
const DOCUMENT = documentState<string | null>("selectionDocument", () => null);
const ELEMENTS = documentState<ElementId[]>("elements", () => NO_ELEMENTS);
const GEOMETRY = documentState<ElementGeometryItem[]>(
  "elementGeometry",
  () => NO_GEOMETRY,
);
const PATH_EDIT_MODE = documentState("pathEditMode", () => false);
const ANCHORS = documentState<readonly number[]>(
  "selectedAnchors",
  () => NO_ANCHORS,
);
const PATH_EDIT_SESSION = documentState<PathEditSession | null>(
  "pathEditSession",
  () => null,
);
const GROUP = documentState<string | null>("activeGroup", () => null);
const GROUP_PATH = documentState<readonly string[]>(
  "activeGroupPath",
  () => NO_GROUPS,
);

export function SelectionProvider({ children }: PropsWithChildren) {
  const scope = useDocumentScope();
  // A selection belongs to its document. When another document replaces
  // it, the engine starts with nothing selected; the mirror must too, or
  // an id the old document selected names whatever element carries it in
  // the new one (an imported deck reuses its ids), and the control bar and
  // panels show a selection nobody made. Until the layout effect below has
  // emptied it, nothing is read from it. Each open document has its own
  // (editor ADR 1250): a switch brings it back as it was.
  const docId = useOptionalDocument()?.handle?.docId ?? null;
  const [selectionDoc, setSelectionDoc] = useDocumentState(scope, DOCUMENT);
  const replaced = selectionDoc !== docId;
  const [heldSelection, setElementSelection] = useDocumentState(
    scope,
    ELEMENTS,
  );
  const elementSelection = replaced ? NO_ELEMENTS : heldSelection;
  // The mirror holds geometry in PAGE space — what the chrome draws and
  // the content pointers map through — which is what the engine answers
  // (element geometry is page-local since engine 0.71.8).
  const [heldGeometry, setElementGeometry] = useDocumentState(scope, GEOMETRY);
  const elementGeometry = replaced ? NO_GEOMETRY : heldGeometry;
  const client = useOptionalCanvasClient();
  // A selection a script makes (`paged.setElementSelection`) lands here
  // the way a click's does — see script-selection.ts.
  useEffect(() => {
    if (!client) return;
    return followScriptSelection(client, {
      setElementSelection,
      setElementGeometry,
    });
  }, [client, setElementSelection, setElementGeometry]);
  const {
    placed: placedGeometry,
    place,
    ask,
  } = usePlacedGeometry(client, elementGeometry);
  // Where a running gesture has the selection (live-geometry.ts).
  const [live] = useState(createLiveGeometry);
  useEffect(() => (client ? live.follow(client) : undefined), [client, live]);
  useLayoutEffect(() => live.landed(elementGeometry), [live, elementGeometry]);
  const liveDoor = { store: live, place, ask };
  // `activeTool` derives from the ToolContext when present. The
  // fallback `useState` keeps `SelectionProvider` usable standalone
  // (e.g. focused unit tests that don't mount `ToolProvider`).
  const tool = useOptionalTool();
  const [legacyToolFallback, setLegacyToolFallback] =
    useState<ActiveTool>("select");
  const activeTool = tool
    ? legacyToolFor(tool.effectiveTool)
    : legacyToolFallback;
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setActiveTool = useCallback(
    (t: ActiveTool) => {
      if (tool) tool.setBaseTool(toolIdForLegacy(t));
      else setLegacyToolFallback(t);
    },
    [tool],
  );
  const [heldPathEdit, setPathEditMode] = useDocumentState(
    scope,
    PATH_EDIT_MODE,
  );
  const pathEditMode = heldPathEdit && !replaced;
  const [heldAnchors, setSelectedAnchorsState] = useDocumentState(
    scope,
    ANCHORS,
  );
  const selectedAnchors = replaced ? NO_ANCHORS : heldAnchors;
  // Keep the array IDENTITY when its contents did not change: this
  // value sits in a context half the panels read, and a marquee writes
  // the selection on every pointer sample.
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setSelectedAnchors = useCallback(
    (indices: readonly number[]) => {
      setSelectedAnchorsState((prev) =>
        sameIndices(prev, indices)
          ? prev
          : indices.length === 0
            ? NO_ANCHORS
            : [...indices],
      );
    },
    [setSelectedAnchorsState],
  );
  const selectedAnchorIndex =
    selectedAnchors.length === 1 ? selectedAnchors[0] : null;
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setSelectedAnchorIndex = useCallback(
    (index: number | null) =>
      setSelectedAnchors(index === null ? NO_ANCHORS : [index]),
    [setSelectedAnchors],
  );
  const [heldSession, setPathEditSession] = useDocumentState(
    scope,
    PATH_EDIT_SESSION,
  );
  const pathEditSession = replaced ? null : heldSession;
  const [heldGroup, setActiveGroupState] = useDocumentState(scope, GROUP);
  const activeGroup = replaced ? null : heldGroup;
  const [heldPath, setActiveGroupPath] = useDocumentState(scope, GROUP_PATH);
  const activeGroupPath = replaced ? NO_GROUPS : heldPath;
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setActiveGroup = useCallback(
    (groupId: string | null, chain?: readonly string[]) => {
      setActiveGroupState(groupId);
      setActiveGroupPath((prev) => groupPathFor(groupId, chain, prev));
    },
    [setActiveGroupState, setActiveGroupPath],
  );

  // Another document replaced this one in its place: empty what was held
  // for the old one, before the paint.
  useLayoutEffect(() => {
    if (!replaced) return;
    setElementSelection(NO_ELEMENTS);
    setElementGeometry(NO_GEOMETRY);
    setPathEditMode(false);
    setSelectedAnchorsState(NO_ANCHORS);
    setPathEditSession(null);
    setActiveGroup(null);
    setSelectionDoc(docId);
  }, [
    replaced,
    docId,
    setSelectionDoc,
    setElementSelection,
    setElementGeometry,
    setPathEditMode,
    setSelectedAnchorsState,
    setPathEditSession,
    setActiveGroup,
  ]);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<SelectionContextValue>(
    () => ({
      elementSelection,
      setElementSelection,
      elementGeometry,
      setElementGeometry,
      placedGeometry,
      activeTool,
      setActiveTool,
      pathEditMode,
      setPathEditMode,
      selectedAnchors,
      setSelectedAnchors,
      selectedAnchorIndex,
      setSelectedAnchorIndex,
      pathEditSession,
      setPathEditSession,
      activeGroup,
      setActiveGroup,
      activeGroupPath,
    }),
    [
      elementSelection,
      setElementSelection,
      elementGeometry,
      setElementGeometry,
      placedGeometry,
      activeTool,
      setActiveTool,
      pathEditMode,
      setPathEditMode,
      selectedAnchors,
      setSelectedAnchors,
      selectedAnchorIndex,
      setSelectedAnchorIndex,
      pathEditSession,
      setPathEditSession,
      activeGroup,
      setActiveGroup,
      activeGroupPath,
    ],
  );

  return (
    <Context.Provider value={value}>
      <LiveGeometryContext.Provider value={liveDoor}>
        {children}
      </LiveGeometryContext.Provider>
    </Context.Provider>
  );
}

/** The selection's geometry with its pasteboard items placed on pages.
 *  Page origins are learned from every page-owned item the mirror holds
 *  and asked for when a pasteboard item's spread has none; they are
 *  forgotten when the document or its pages change. */
function usePlacedGeometry(
  client: ReturnType<typeof useOptionalCanvasClient>,
  geometry: ElementGeometryItem[],
): {
  placed: ElementGeometryItem[];
  /** The same placing for other items of the document. */
  place: (items: ElementGeometryItem[]) => ElementGeometryItem[];
  /** Ask where the pages of `items`' spreads sit, once where `place` could
   *  not say; it can when the answer is in. */
  ask: (items: readonly ElementGeometryItem[]) => void;
} {
  const handle = useOptionalDocument()?.handle ?? null;
  const pagesKey = handle
    ? `${handle.docId}|${handle.pageIds.join(",")}|${handle.pageSizesPt.flat().join(",")}`
    : "";
  const [learned, setLearned] = useState<{ key: string; pages: SpreadPages }>({
    key: pagesKey,
    pages: NO_SPREAD_PAGES,
  });
  const base = learned.key === pagesKey ? learned.pages : NO_SPREAD_PAGES;
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const known = useMemo(
    () => learnSpreadPages(base, geometry),
    [base, geometry],
  );
  // What this render learned is kept for the next, so an origin read off
  // one selection still places the next selection's pasteboard items.
  // Stored while rendering (React's "storing information from previous
  // renders"): React renders again at once with it, before committing, and
  // `learnSpreadPages` returns its input when nothing is new, so the
  // second render stores nothing.
  if (known !== base || learned.key !== pagesKey) {
    setLearned({ key: pagesKey, pages: known });
  }

  // Ask once per spread and page layout; a spread with no page-owned
  // item to read an origin off answers nothing, and asking again would
  // not change that.
  const asked = useRef(new Set<string>());
  const ask = (items: readonly ElementGeometryItem[]) => {
    if (!client) return;
    for (const spreadId of unplacedSpreads(items, known)) {
      const question = `${pagesKey}|${spreadId}`;
      if (asked.current.has(question)) continue;
      asked.current.add(question);
      probeSpreadPages(client, spreadId)
        .then((found) =>
          setLearned((prev) =>
            prev.key === pagesKey
              ? { key: pagesKey, pages: mergeSpreadPages(prev.pages, found) }
              : prev,
          ),
        )
        .catch(() => {});
    }
  };
  const askForSelection = useEffectEvent(() => ask(geometry));
  useEffect(() => {
    askForSelection();
  }, [client, geometry, known, pagesKey]);

  const sizeOf = (pageId: string): readonly [number, number] | null => {
    const i = handle ? handle.pageIds.indexOf(pageId) : -1;
    return i >= 0 ? (handle!.pageSizesPt[i] ?? null) : null;
  };
  const place = (items: ElementGeometryItem[]) =>
    placeOnPages(items, known, sizeOf);
  return { placed: place(geometry), place, ask };
}

/** The selection, or null outside a SelectionProvider (a chrome piece
 *  that also renders standalone). */
export function useOptionalSelection(): SelectionContextValue | null {
  return useContext(Context);
}

const sameElement = (a: ElementId, b: ElementId) =>
  a.kind === b.kind && JSON.stringify(a.id) === JSON.stringify(b.id);

/**
 * The element selection the components below see, narrowed to `ids` (the
 * interaction spec's D-16: a property that applies to part of a selection
 * edits the stated subset, "Applies to 2 of 3"). The bindings below read
 * and write those objects only; the setters stay the editor's own, so a
 * click there still selects in the editor.
 */
export function SelectionSubset(props: {
  ids: readonly ElementId[];
  children: ReactNode;
}) {
  const ctx = useSelection();
  const keep = (id: ElementId) => props.ids.some((k) => sameElement(k, id));
  const value: SelectionContextValue = {
    ...ctx,
    elementSelection: ctx.elementSelection.filter(keep),
    elementGeometry: ctx.elementGeometry.filter((g) => keep(g.id)),
    placedGeometry: ctx.placedGeometry.filter((g) => keep(g.id)),
  };
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

/**
 * The element selection the components below see, pinned to `ids`
 * whatever the canvas selects (a panel locked to an object, Direct Layout
 * 07.03): the bindings below read and write those objects, and a field's
 * draft, keyed by its targets, stays with them. `geometry` is theirs, as
 * the caller read it. `ids` null passes the editor's selection through,
 * so pinning and following again keep the tree below as it is. The
 * setters stay the editor's own: a click there still selects in the
 * editor.
 */
export function SelectionPinned(props: {
  ids: readonly ElementId[] | null;
  geometry: readonly ElementGeometryItem[];
  children: ReactNode;
}) {
  const ctx = useSelection();
  const value: SelectionContextValue =
    props.ids === null
      ? ctx
      : {
          ...ctx,
          elementSelection: [...props.ids],
          elementGeometry: [...props.geometry],
          placedGeometry: [...props.geometry],
        };
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

/**
 * The selection a dock tab's panel reads, given anew each time the tab
 * shows. A tab that is not the active one sits in a hidden <Activity>
 * (ADR 240), and a selection made while it is hidden can fail to reach
 * the fields below it: shown again, they kept the selection they last
 * rendered with (the Slide panel stayed empty after a placeholder was
 * selected under another tab). Shown, the value is a fresh object, so
 * every reader below renders with the selection as it is now; hidden, the
 * editor's own passes through.
 */
export function SelectionShown(props: { shown: boolean; children: ReactNode }) {
  const ctx = useSelection();
  const value = props.shown ? { ...ctx } : ctx;
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

/** `selection` with the elements selected in the document of `scope` in
 *  place of the one on screen's: to read and to set from outside React. */
export function selectionOfDocument(
  scope: EditorScope,
  selection: SelectionContextValue,
): SelectionContextValue {
  const elements = scope.get(ELEMENTS);
  const geometry = scope.get(GEOMETRY);
  return {
    ...selection,
    elementSelection: elements.get(),
    setElementSelection: elements.write,
    elementGeometry: geometry.get(),
    setElementGeometry: geometry.write,
  };
}

export function useSelection(): SelectionContextValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useSelection called outside SelectionProvider");
  }
  return ctx;
}
