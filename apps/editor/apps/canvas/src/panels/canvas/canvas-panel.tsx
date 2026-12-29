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

// Canvas panel — the center viewport of the shell.
//
// Owns the gesture/hit orchestration callbacks that previously
// lived as inline closures in CanvasApp. Reads from the five
// state contexts + the instrumentation context; the only
// panel-local state is the legacy `hitSelection` (used by the
// overlay to highlight the most recent hit) and the container
// `<div>` ref for ResizeObserver bookkeeping.

import { useCallback, useEffect, useEffectEvent, useRef } from "react";

import {
  useCanvasClient,
  useCamera,
  useContentSelection,
  useDocument,
  useInstrumentation,
  useOverlaySignals,
  useSelection,
  useScoped,
  ALIGN_SCOPE,
  CONTEXT_SHARED_TOOL_IDS,
  clickKeyObject,
  useOptionalEditContextStack,
  useOptionalTableSelection,
  useRegistries,
  useRegistryView,
  tableCellElementId,
  type PanelProps,
  type SelectionState,
  type TableCellSelection,
  useChromeRegions,
  useEscapeHandler,
  useSessionRole,
  ModifierHints,
} from "@paged-media/shell";

import type {
  ElementId,
  GesturePressResult,
  PressTarget,
  SelectionMode,
  TextCellAddr,
} from "@paged-media/client";
import { onDocumentChange, type CanvasClient } from "@paged-media/client";
import { ViewportCanvas } from "../../ui/ViewportCanvas";
import { EmptyCanvas } from "./empty-canvas";
import { useGestureSpine } from "../../ui/useGestureSpine";
import { cellAabb } from "../tables/cell-geometry";
import { useCellRangeKeys } from "./cell-range-keys";

export function CanvasPanel(_props: PanelProps) {
  // Phase 2 — the gesture spine. `toolGesture` is non-null only while
  // the effective tool carries a handler (Rectangle, …); select/text
  // keep `null` and run ViewportCanvas's proven legacy pointer path.
  // Hand/Zoom (incl. Space / Cmd+Space spring-loads) reuse the legacy
  // pan machinery + a click-zoom rather than gesture handlers.
  const {
    toolGesture,
    cursor: toolCursor,
    effectiveTool,
    modifierHints,
  } = useGestureSpine();
  // A tool whose click and drag are different halves of one tool (Type:
  // caret on click, new text frame on drag) declares BOTH a legacyKey
  // and a gesture. ViewportCanvas needs to know, because otherwise the
  // gesture branch commits and returns before the click branch ever runs.
  const tools = useRegistryView(useRegistries().tools);
  const legacyKeyForTool = tools.get(effectiveTool)?.legacyKey ?? null;
  // A preview canvas (the `form` preset, editor ADR 294) only pans and
  // zooms: every drag pans and a click selects nothing, as with the Hand.
  const preview = useChromeRegions().canvas.preview;
  const forcePan = effectiveTool === "paged.tool.hand" || preview;
  // A filler or a viewer moves nothing by dragging, so one finger pans the
  // page and a tap selects (editor ADR 294); a pen or a mouse is unchanged.
  const role = useSessionRole();
  const touchPans = role === "filler" || role === "viewer";
  // Direct Selection reaches the leaf: a click on a grouped item selects
  // that item, not its group (F-29), as in InDesign.
  const directSelect = effectiveTool === "paged.tool.directSelect";
  const zoomClick = effectiveTool === "paged.tool.zoom";
  const client = useCanvasClient();
  const { camera, setCamera, setViewportSize, anchorViewportResize } =
    useCamera();
  const { handle, resolution, loading } = useDocument();
  const {
    elementSelection,
    setElementSelection,
    setElementGeometry,
    placedGeometry,
    activeTool,
    activeGroup,
    setActiveGroup,
    pathEditMode,
    pathEditSession,
  } = useSelection();
  const { contentSelection, setContentSelection } = useContentSelection();
  const tableSelection = useOptionalTableSelection();
  // Direct Layout 09.22 — Shift+arrows grow a cell range.
  useCellRangeKeys();
  const { fps, gpuActive, layoutCacheStats } = useInstrumentation();
  const { hitSelection, setHitSelection } = useOverlaySignals();
  // WP4.4 — the Align panel's scope and key object (a click sets the key).
  const alignScope = useScoped(ALIGN_SCOPE);

  // W3.A2 — resolve a table cell selection from a hit's tableContext.
  // The hit carries `{tableId,row,col}` + the owning `storyId` + the
  // page-local frame AABB; try to refine the outline to the precise
  // per-cell rect via elementGeometry(cellElementId), falling back to
  // the frame AABB. A non-table hit clears any prior cell selection.
  // eslint-disable-next-line no-restricted-syntax -- a dependency of a callback handed to a component that compares it (ADR 229)
  const resolveTableCell = useCallback(
    (s: SelectionState | null) => {
      if (!tableSelection) return;
      const tc = s?.hit.tableContext ?? null;
      const storyId = s?.hit.storyId ?? null;
      if (!s || !tc || !storyId) {
        tableSelection.clearCell();
        return;
      }
      const base: TableCellSelection = {
        storyId,
        tableId: tc.tableId,
        row: tc.row,
        col: tc.col,
        pageId: s.pageId,
        frameBounds: s.hit.frameBounds
          ? [
              s.hit.frameBounds.top,
              s.hit.frameBounds.left,
              s.hit.frameBounds.bottom,
              s.hit.frameBounds.right,
            ]
          : null,
        cellRect: null,
      };
      // Optimistically select with the frame-AABB outline, then refine
      // to a precise cell rect when the engine resolves geometry for
      // the TableCell ElementId (page-space AABB via item transform).
      tableSelection.selectCell(base);
      const cellId: ElementId = tableCellElementId(base);
      void client
        .elementGeometry([cellId])
        .then((items) => {
          const item = items[0];
          if (!item) return;
          tableSelection.selectCell(
            { ...base, cellRect: cellAabb(item) },
            { refine: true },
          );
        })
        .catch(() => {
          /* engine can't resolve per-cell geometry yet — frame AABB
             outline stays. */
        });
    },
    [client, tableSelection],
  );

  // ED-8 — a cell CARET selects its cell for the table surfaces too. The
  // Table panel and the cell outline read the table-cell selection, which
  // only the canvas click above wrote; a caret placed in a cell any other
  // way (automation, a double-click entering the text, a script) reached
  // no panel. The caret's cell qualifier now drives it, its page and
  // outline resolved from the engine's per-cell geometry.
  useEffect(() => {
    if (!tableSelection) return;
    const caret = contentSelection;
    const at = caret?.cell ?? null;
    if (!caret || !at) return;
    const now = tableSelection.cell;
    if (
      now &&
      now.storyId === caret.storyId &&
      now.tableId === at.tableId &&
      now.row === at.row &&
      now.col === at.col
    ) {
      return;
    }
    const base: TableCellSelection = {
      storyId: caret.storyId,
      tableId: at.tableId,
      row: at.row,
      col: at.col,
      // Until the geometry answers: the panel works, the outline waits.
      pageId: "" as TableCellSelection["pageId"],
      frameBounds: null,
      cellRect: null,
    };
    tableSelection.selectCell(base);
    void client
      .elementGeometry([tableCellElementId(base)])
      .then((items) => {
        const item = items[0];
        if (!item?.pageId) return;
        tableSelection.selectCell(
          { ...base, pageId: item.pageId, cellRect: cellAabb(item) },
          { refine: true },
        );
      })
      .catch(() => {});
  }, [client, contentSelection, tableSelection]);

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Track the panel's container size so the camera context's
  // viewportSize stays in sync: the panel observes its own container.
  //
  // The ref only exists once a document is loaded (the empty state
  // renders without it), so the observer must re-attach when the
  // handle arrives — otherwise viewportSize wedges at [0,0] and
  // every context-driven camera fit collapses to the minimum zoom.
  const loaded = handle != null && handle.pageCount > 0;
  useEffect(() => {
    if (!loaded || !containerRef.current) return;
    const el = containerRef.current;
    // Seed immediately — ResizeObserver deliveries ride the rendering
    // steps, which a hidden/occluded tab suspends entirely.
    const r0 = el.getBoundingClientRect();
    if (r0.width > 0 && r0.height > 0) setViewportSize([r0.width, r0.height]);
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setViewportSize([r.width, r.height]);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded, setViewportSize]);

  // The group chain (outermost first) of the item selected inside the
  // active group, from the click or double-click that selected it: what
  // Escape climbs.
  const groupChainRef = useRef<readonly string[]>([]);

  // Track L, F-29 — Escape climbs out of an entered group ONE LEVEL at a
  // time, as in InDesign (editor ADR 250): a member selects its innermost
  // group, a nested group the group holding it, and the outermost group
  // leaves the group (it stays selected). The key is the canvas's only
  // where the key-ownership rule says so (ADR 234), and path-edit mode
  // owns its own Escape.
  const climbOut = () => {
    if (activeGroup === null) return;
    const chain = groupChainRef.current;
    const selected = elementSelection.length === 1 ? elementSelection[0] : null;
    const at =
      selected?.kind === "group" ? chain.indexOf(selected.id as string) : -1;
    // A member selects its innermost group; a group the one above it.
    const level =
      selected && selected.kind !== "group" ? chain.length - 1 : at - 1;
    if (level < 0 || !chain.includes(activeGroup)) {
      setActiveGroup(null);
      return;
    }
    const group = chain[level]!;
    if (level === 0) setActiveGroup(null);
    void client
      .setElementSelection([{ kind: "group", id: group }], "replace")
      .then(async (ids) => {
        setElementSelection(ids);
        setElementGeometry(await client.elementGeometry(ids));
      })
      .catch(() => {});
  };

  // The canvas's Escape handlers (editor ADR 1207, §12.1). The canvas's
  // own gesture, a tool's state between presses (the Pen's path, its
  // handler's `busy()`) and path editing answer in the gesture and
  // transient tiers (ViewportCanvas, useGestureSpine, usePathEditMode;
  // editor ADR 1210). Below them an entered group climbs one level, and at
  // the top level Escape clears the selection (ADR 1201, amending ADR 250
  // decision 3), whatever tool is in hand.
  useEscapeHandler({
    id: "paged.group.climb",
    tier: "group",
    isActive: () => activeGroup !== null,
    resolve: () => climbOut(),
  });
  useEscapeHandler({
    id: "paged.selection.clear",
    tier: "selection",
    isActive: () => elementSelection.length > 0,
    resolve: () => {
      void client
        .setElementSelection([], "replace")
        .then(() => {
          setElementSelection([]);
          setElementGeometry([]);
        })
        .catch(() => {});
    },
  });

  // eslint-disable-next-line no-restricted-syntax -- handed to a component that compares it (ADR 229)
  const onHit = useCallback(
    (
      s: SelectionState | null,
      modifiers?: { shift?: boolean; cmd?: boolean },
    ) => {
      setHitSelection(s);
      // Direct Layout 09.22 — Shift-click on another cell of the selected
      // cell's table makes the cells between a range: the cells are
      // selected as cells (no caret), the table's frame stays selected.
      // In the anchor's own cell it is the text's (a caret extends) until
      // a range is there to shrink.
      const hitCell = s?.hit.tableContext ?? null;
      const anchor = tableSelection?.cell ?? null;
      if (
        modifiers?.shift &&
        tableSelection &&
        hitCell &&
        anchor &&
        s?.hit.storyId === anchor.storyId &&
        hitCell.tableId === anchor.tableId &&
        (anchor.focus ||
          hitCell.row !== anchor.row ||
          hitCell.col !== anchor.col)
      ) {
        tableSelection.extendCell({ row: hitCell.row, col: hitCell.col });
        setContentSelection(null);
        return;
      }
      // W3.A2 — track table cell selection off the hit's tableContext
      // (independent of tool: a select click on a cell outlines it, a
      // text click into a cell keeps it addressed for the Table panel).
      resolveTableCell(s);
      if (activeTool === "select") {
        // D-01 (editor ADR 1201, amending ADR 235): Shift-click toggles
        // membership; Cmd (Ctrl) does the same, as before.
        const mode: SelectionMode =
          modifiers?.shift || modifiers?.cmd ? "toggle" : "replace";
        if (s && s.hit.element) {
          // Track L — selection target depends on `activeGroup`:
          //   activeGroup === null
          //       → click selects the OUTERMOST containing group
          //         (groupChain[0]) so transforms apply to the
          //         whole group. Falls back to the hit element
          //         when the click isn't inside any group.
          //   activeGroup === <gid>
          //       → click stays scoped to leaves whose chain
          //         includes <gid>. Hits OUTSIDE the active
          //         group exit it and select that element
          //         (matches InDesign's "group escape" UX).
          const chain = s.hit.groupChain ?? [];
          let target = s.hit.element;
          let nextActive = activeGroup;
          if (directSelect) {
            // The leaf, whatever group it is in; the active group stays.
          } else if (activeGroup === null) {
            if (chain.length > 0) {
              target = { kind: "group" as const, id: chain[0] };
            }
          } else if (!chain.includes(activeGroup)) {
            // Hit fell outside the active group — exit and
            // select what the user actually clicked. If the
            // outside element is itself in a different group,
            // select that group (mirrors the no-activeGroup
            // branch above).
            nextActive = null;
            if (chain.length > 0) {
              target = { kind: "group" as const, id: chain[0] };
            }
          }
          // WP4.4 — Align to key object: a plain click on one of the
          // selected objects makes it the key and keeps the selection.
          if (
            mode === "replace" &&
            nextActive === activeGroup &&
            clickKeyObject(alignScope, elementSelection, target)
          ) {
            return Promise.resolve(elementSelection);
          }
          if (nextActive !== activeGroup) setActiveGroup(nextActive);
          groupChainRef.current = chain;
          setContentSelection(null);
          // Resolves to the selection made, which a press-drag then
          // moves (F-26).
          return client
            .setElementSelection([target], mode)
            .then(async (ids) => {
              setElementSelection(ids);
              setElementGeometry(await client.elementGeometry(ids));
              return ids;
            })
            .catch(() => {
              /* worker reload / disconnect — fine */
              return null;
            });
        } else if (!modifiers?.shift && !modifiers?.cmd) {
          // Empty hit → clear selection AND exit any active
          // group (clicking on the pasteboard escapes everything).
          if (activeGroup !== null) setActiveGroup(null);
          void client
            .setElementSelection([], "replace")
            .then(() => {
              setElementSelection([]);
              setElementGeometry([]);
            })
            .catch(() => {});
        }
        setContentSelection(null);
        return;
      }
      // Text tool — click on text → caret at offset.
      if (
        s &&
        s.hit.storyId &&
        s.hit.offsetWithinStory !== null &&
        s.hit.offsetWithinStory !== undefined
      ) {
        // W2.11 (tables v2) — a Type-tool click that lands inside a
        // table cell carries the hit's `tableContext`; the engine
        // already reports `offsetWithinStory` CELL-LOCAL for an in-cell
        // hit (proven by the cell-text probe), so we ride the v35 `cell`
        // qualifier on the selection. The round-tripping setter posts it
        // to the worker (caret + selection geometry resolve IN the cell)
        // and `useTextEditing` forwards it onto every insert/delete, so
        // typing edits the cell's stream. A non-table hit leaves `cell`
        // undefined — body addressing, byte-identical to before.
        const tc = s.hit.tableContext ?? null;
        const cell: TextCellAddr | undefined = tc
          ? { tableId: tc.tableId, row: tc.row, col: tc.col }
          : undefined;
        setContentSelection({
          storyId: s.hit.storyId,
          start: s.hit.offsetWithinStory,
          end: s.hit.offsetWithinStory,
          affinity: false,
          cell,
        });
      } else {
        setContentSelection(null);
      }
    },
    [
      activeTool,
      activeGroup,
      alignScope,
      client,
      elementSelection,
      resolveTableCell,
      tableSelection,
      setActiveGroup,
      directSelect,
      setContentSelection,
      setElementGeometry,
      setElementSelection,
      setHitSelection,
    ],
  );

  // IC5 (engine ADR 1303) — the press off the selection asks the engine
  // once (`beginGestureAt`): it picks by the click's group rule (the
  // outermost group; inside an entered group, its member; with Direct
  // Selection, the leaf) and selects, and the canvas mirrors what it chose.
  const pressTarget: PressTarget = directSelect
    ? { kind: "leaf" }
    : activeGroup !== null
      ? { kind: "inGroup", id: activeGroup }
      : { kind: "outermost" };
  const onPressSelected = (
    result: GesturePressResult,
    pageId: import("@paged-media/client").PageId,
    pagePoint: [number, number],
  ) => {
    setHitSelection({ pageId, docPoint: pagePoint, hit: result.hit });
    if (!result.selectionChanged && result.target === null) return;
    const chain = result.hit.groupChain ?? [];
    if (!directSelect && activeGroup !== null && !chain.includes(activeGroup))
      setActiveGroup(null);
    groupChainRef.current = chain;
    setContentSelection(null);
    setElementSelection(result.selection);
    void client
      .elementGeometry(result.selection)
      .then(setElementGeometry)
      .catch(() => {});
  };

  // eslint-disable-next-line no-restricted-syntax -- handed to a component that compares it (ADR 229)
  const onMarquee = useCallback(
    (
      pageId: import("@paged-media/client").PageId,
      rect: [number, number, number, number],
      modifiers?: { shift?: boolean; cmd?: boolean },
      direction?: "contain" | "intersect",
    ) => {
      // A Shift marquee adds what it takes; Cmd toggles (ADR 235, amended).
      const mode: SelectionMode = modifiers?.shift
        ? "add"
        : modifiers?.cmd
          ? "toggle"
          : "replace";
      // D-01 — by direction, and by the click's group rule: the top-level
      // items (a group as one), the entered group's members, or with Direct
      // Selection the leaves.
      const scope = directSelect
        ? undefined
        : activeGroup !== null
          ? { kind: "group" as const, id: activeGroup }
          : { kind: "document" as const };
      void client
        .marqueeHits(pageId, rect, {
          mode: direction ?? "intersect",
          ...(scope ? { scope } : {}),
        })
        .then((ids) => client.setElementSelection(ids, mode))
        .then((ids) => {
          setElementSelection(ids);
          return client.elementGeometry(ids);
        })
        .then(setElementGeometry)
        .catch(() => {});
    },
    [
      client,
      setElementGeometry,
      setElementSelection,
      directSelect,
      activeGroup,
    ],
  );

  // eslint-disable-next-line no-restricted-syntax -- handed to a component that compares it (ADR 229)
  const adoptingCopies = useRef(false);
  const onDuplicated = () => {
    adoptingCopies.current = true;
    void copiesMade(client)
      .then(({ copies, places }) => {
        // They lie at the top level: a group a member was copied out of is
        // left. (None were made when the drag could only move.)
        const made =
          JSON.stringify(copies) !== JSON.stringify(elementSelection);
        if (made) setActiveGroup(null);
        setElementSelection(copies);
        setElementGeometry(places);
      })
      .catch(() => {})
      .then(() => {
        adoptingCopies.current = false;
      });
  };

  // The geometry mirror follows the DOCUMENT, not only the pointer. It
  // was refreshed on clicks, marquees and gestures, so an edit from
  // anywhere else — a panel, a script, Place, undo — left the overlays
  // and inspectors reading the frame as it was before: a frame that had
  // just received a photo still said `hasImage: false`, and the
  // Properties panel kept calling it a Frame.
  const currentSelection = useEffectEvent(() => elementSelection);
  useEffect(() => {
    const refresh = () => {
      const ids = currentSelection();
      if (ids.length === 0) return;
      const asked = JSON.stringify(ids);
      void client
        .elementGeometry(ids)
        .then((items) => {
          // A reply for a selection the user has since left is stale, and
          // so is the originals' while the copies of an Alt-drag come.
          if (
            !adoptingCopies.current &&
            JSON.stringify(currentSelection()) === asked
          ) {
            setElementGeometry(items);
          }
        })
        .catch(() => {});
    };
    const offChange = onDocumentChange(client, refresh);
    // A gesture that ends without a commit changes no document, but what
    // was read while it ran is of its preview.
    const offReplies = client.subscribe((msg) => {
      if (msg.kind === "gestureCancelled" || msg.kind === "gestureFailed")
        refresh();
    });
    return () => {
      offChange();
      offReplies();
    };
  }, [client, setElementGeometry]);

  // K-1 — refresh the ACTIVE edit context's frame geometry on entry. The
  // cached `elementGeometry` only updates on the click/marquee/gesture
  // selection paths, so a context entered after a programmatic selection
  // (a panel's lower-to-frame) or after a mutation that moved the frame
  // (rotate via script/panel) would hand the content-pointer dispatch a
  // stale or absent transform — and the FIRST in-frame click would fall
  // into the commit-exit branch instead of selecting a cell (found by
  // the sheet-modal-session e2e).
  const editContextStack = useOptionalEditContextStack();
  const activeScopeRoot = editContextStack?.active?.scopeRoot ?? null;
  useEffect(() => {
    if (!activeScopeRoot) return;
    void client
      .elementGeometry([activeScopeRoot])
      .then((items) => {
        if (items.length > 0) setElementGeometry(items);
      })
      .catch(() => {});
  }, [activeScopeRoot, client, setElementGeometry]);

  // eslint-disable-next-line no-restricted-syntax -- handed to a component that compares it (ADR 229)
  const onDoubleClickGroup = useCallback(
    (
      groupId: string,
      hitElement: import("@paged-media/client").ElementId | null,
      chain: readonly string[] = [groupId],
    ) => {
      // Track L — double-click enters the group: set
      // `activeGroup` AND select the leaf the user clicked.
      // Subsequent single-clicks stay scoped to that group's
      // members via `onHit`'s activeGroup branch; Escape (and
      // empty-pasteboard clicks) exit.
      // The chain names the entered path, so the breadcrumb shows each
      // group level (editor ADR 1214).
      setActiveGroup(groupId, chain);
      groupChainRef.current = chain;
      const target = hitElement;
      if (!target) return;
      void client
        .setElementSelection([target], "replace")
        .then((ids) => {
          setElementSelection(ids);
          return client.elementGeometry(ids);
        })
        .then(setElementGeometry)
        .catch(() => {});
    },
    [client, setActiveGroup, setElementGeometry, setElementSelection],
  );

  // UX audit F-10 (editor ADR 1205): New, Open, recent documents and the
  // formats the editor opens. While a document opens, the shell shows
  // its stage over this surface instead (UXI-PRF-003).
  if (!handle || handle.pageCount === 0)
    return loading ? <div style={loadingStyle} /> : <EmptyCanvas />;

  return (
    <div ref={containerRef} style={containerStyle}>
      <ViewportCanvas
        client={client}
        docId={handle.docId}
        pageIds={handle.pageIds}
        pageSizesPt={handle.pageSizesPt}
        pageOriginsPt={handle.pageOriginsPt}
        camera={camera}
        onCameraChange={setCamera}
        // UXI-CAM-003 — a dock that opens, closes or is dragged keeps the
        // document point at the viewport's centre.
        onViewportResize={anchorViewportResize}
        activeTool={activeTool}
        toolGesture={toolGesture}
        toolSharedAcrossContexts={CONTEXT_SHARED_TOOL_IDS.includes(
          effectiveTool,
        )}
        legacyKeyForTool={legacyKeyForTool}
        cursor={toolCursor}
        forcePan={forcePan}
        touchPans={touchPans}
        zoomClick={zoomClick}
        // Path-edit mode hands the canvas pointer to the session — but
        // only while the legacy select path is the one in charge: a tool
        // with its own gesture (the Pen, with the mode still on) keeps
        // its pointer.
        pathEdit={pathEditMode && !toolGesture ? pathEditSession : null}
        elementSelection={elementSelection}
        // Pasteboard items placed on a page: the chrome is drawn there,
        // so the canvas hit-tests and anchors gestures in the same space.
        elementGeometry={placedGeometry}
        onHit={onHit}
        pressAt={
          activeTool === "select"
            ? { target: pressTarget, onSelected: onPressSelected }
            : null
        }
        onMarquee={onMarquee}
        onDuplicated={onDuplicated}
        onDoubleClickGroup={onDoubleClickGroup}
        selection={hitSelection}
        fps={fps}
        gpuActive={gpuActive}
        resolution={resolution}
        layoutCacheStats={layoutCacheStats}
      />
      <ModifierHints toolId={effectiveTool} hints={modifierHints} />
    </div>
  );
}

/** The copies an Alt-drag's commit made, with their places. Adding nothing
 *  to the engine's selection answers it as it is: the copies (engine ADR
 *  1518). */
async function copiesMade(client: CanvasClient) {
  const copies = await client.setElementSelection([], "add");
  return { copies, places: await client.elementGeometry(copies) };
}

/** The empty surface a first open's stages are shown over. */
const loadingStyle: React.CSSProperties = {
  width: "100%",
  height: "100%",
  background: "var(--canvas-surround)",
};

const containerStyle: React.CSSProperties = {
  position: "relative",
  width: "100%",
  height: "100%",
};
