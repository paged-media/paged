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

// The grid panel — the INTERIM sheets-mode grid (spec §8.1, S-02). This is
// the panel-hosted grid, NOT sheets-mode-in-frame (still SDK-blocked: S-01
// editContext/objectType throw; S-02 the in-frame Vello surface is a gap).
// The panel paints the engine's already-windowed GridScene as an SVG over
// the active sheet, scrolls by re-requesting a window, click-selects a
// cell, and overlays an <input> editor that commits on Enter.
//
// A React expert-leaf factory closing over BundleHost + the session, built
// from host surfaces + React ONLY (no @paged-media/shell). ALL spreadsheet
// work is the engine's (windowing, formatting, recalc happen in Rust); the
// panel reads the session's scene snapshot and the PURE geometry helpers
// (gridSceneToSvg / hitCell / cellEditorRect) from sheet-host-model and
// triggers session actions (setGridSelection, editCell). Token-layer
// styling (--pg-*, --space-*, --font-mono, --radius-*) mirrors the
// workbook panel so it reads native in both themes.
//
// The cells are the workbook's own: the scene carries the fills and font
// colours the workbook stores (ADR 510, ADR 518), so the grid surface is
// paper (`--paper-*`, the same in every theme), as the frame's grid is
// drawn on the page. A stored dark ink (an Excel workbook's default font
// is "Text 1", black) on the dark panel could not be read; what has no
// colour of its own (text, gridlines, the selection, the cell editor)
// takes the paper's ink, rule and selection.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { trustedHtml } from "@paged-media/helpers";
import {
  About,
  Checkbox,
  color,
  Disclosure,
  font,
  paper,
  radius,
  space,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type {
  BundleHost,
  WorkbookEditorProps,
  WorkbookRange,
} from "@paged-media/plugin-api";
import {
  DEFAULT_GRID_SVG_OPTIONS,
  applyCompletion,
  arityHint,
  cellEditorRect,
  cellRect,
  completionTokenAt,
  gridSceneToSvg,
  hitCell,
  hitFillHandle,
  matchFunctions,
  type FunctionEntry,
  type GridScene,
  type GridSelection,
} from "../../../sheet-host-model/src";

import type { FindMatch } from "../engine";
import { GRID as M } from "../messages";
import { isReadOnlySource } from "../source-relationship";
import {
  draftAddress,
  EXPANDED,
  expandedViewportHeight,
  isPendingSwitch,
  PendingSwitch,
  useSharedDraft,
  type CellDraft,
} from "./grid-draft";
import { SourceLine } from "./source-line";
import {
  columnLabel,
  type SessionNotice,
  type WorkbookSession,
} from "../session";
import {
  fillTarget,
  fullyVisible,
  gridKeyAction,
  scrollToShow,
  type AdvanceDir,
} from "../grid-nav";

// ---------------------------------------------------------------- styles

const kicker: CSSProperties = {
  font: `700 10px ${font.sans}`,
  letterSpacing: font.trackingWide,
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: `0 0 ${space[2]}`,
};

const note: CSSProperties = {
  margin: `${space[3]} 0 0`,
  font: `10px/1.5 ${font.sans}`,
  color: "var(--pg-muted-fg)",
};

// The cell editor sits on the paper, over its cell.
const editorInput: CSSProperties = {
  position: "absolute",
  boxSizing: "border-box",
  font: `12px ${font.mono}`,
  color: paper.ink,
  background: paper.surface,
  border: `1px solid ${paper.selection}`,
  borderRadius: 0,
  padding: "0 3px",
  margin: 0,
  outline: "none",
};

const formulaBarRow: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  gap: space[1],
  position: "relative",
};

const cellRefBadge: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: 44,
  padding: "0 6px",
  font: `11px ${font.mono}`,
  color: "var(--pg-muted-fg)",
  background: color.muted,
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
};

const formulaInput: CSSProperties = {
  flex: 1,
  boxSizing: "border-box",
  font: `12px ${font.mono}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "4px 6px",
  outline: "none",
};

const completionList: CSSProperties = {
  position: "absolute",
  top: "calc(100% + 2px)",
  left: 48,
  right: 0,
  zIndex: 2,
  listStyle: "none",
  margin: 0,
  padding: 0,
  maxHeight: 180,
  overflowY: "auto",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  boxShadow: "var(--shadow-md, 0 4px 12px rgba(0,0,0,0.18))",
};

// The viewport the grid windows into (content-space pt). Its WIDTH follows
// the panel: a ResizeObserver measures the panel's content box, so the grid
// fills a narrow dock and grows when the dock is widened. The default is the
// width of the standard 320 px dock, used until the first measurement (and
// where there is no ResizeObserver, e.g. headless tests). Scroll steps move
// the origin one row/col at a time (the engine re-windows from there).
const DEFAULT_VIEWPORT_W_PT = 280;
const MIN_VIEWPORT_W_PT = 120;
const VIEWPORT_H_PT = 320;
/** The surface's left + right border, inside the measured content box. */
const SURFACE_BORDER_PX = 2;

/** The pixel size the SVG renders at (1 pt = 1 px in the interim panel; the
 *  in-frame surface honours the document zoom). */
const PX_PER_PT = 1;

/** What the grid shows when another bundle's workbook is edited in it
 *  (extensions ADR 1102): the cells the consumer reads, tinted. */
interface EmbeddedGrid {
  ranges: readonly WorkbookRange[];
}

/** The grid panel: the workbook's grid in a dock panel. */
export function makeGridPanel(
  _host: BundleHost,
  session: WorkbookSession,
): () => ReactElement {
  const View = makeGridView(session, null);
  // A declaration, so the React Compiler sees the component (editor ADR 229).
  function GridPanel(): ReactElement {
    return <View />;
  }
  return GridPanel;
}

/** The grid as the workbook editor's surface (extensions ADR 1102): the
 *  formula bar, the grid sized to the box the consumer gives, sheet tabs,
 *  and the consumer's ranges tinted. Find, the empty state's "New
 *  workbook" and the panel's notes are left out. */
export function makeWorkbookGrid(
  session: WorkbookSession,
  ranges: readonly WorkbookRange[] = [],
): (props: WorkbookEditorProps) => ReactElement {
  return makeGridView(session, { ranges });
}

/** The chrome of the embedded grid above and below the cells (px): the
 *  formula bar, the scroll row, the sheet tabs and the gaps. */
const EMBEDDED_CHROME_PX = 120;

/** Office's tints for what a chart reads: names red, categories purple,
 *  values blue. */
const ROLE_TINT: Record<NonNullable<WorkbookRange["role"]>, string> = {
  name: "rgba(220, 60, 60, 0.18)",
  category: "rgba(140, 80, 200, 0.18)",
  value: "rgba(50, 110, 220, 0.16)",
};

function makeGridView(
  session: WorkbookSession,
  embedded: EmbeddedGrid | null,
): (props: Partial<WorkbookEditorProps>) => ReactElement {
  // A declaration, so the React Compiler sees the component (it cannot
  // see `return function GridPanel()`, editor ADR 229).
  function GridPanel(props: Partial<WorkbookEditorProps>): ReactElement {
    // Re-render on session changes (selection set, cell committed, import).
    // The session as a render value (react-live, editor ADR 229): a new
    // view after every change, so what is read from it is read again.
    const live = useLive(session, onDidChangeOf);
    const { t } = useStrings();

    // Scroll origin (the window's top-left cell). The engine windows from
    // here; scrolling re-requests a new window (virtualization in Rust).
    const [firstRow, setFirstRow] = useState(0);
    const [firstCol, setFirstCol] = useState(0);
    // Direct Layout 31.02 — the draft is the session's one open cell edit,
    // shared with the control bar and the frame (`useSharedDraft`).
    const [draft, setDraft] = useSharedDraft(live, session);
    // Direct Layout 31.02 — the larger grid: the same component laid over
    // the work area, so the address, the draft and the scroll stay.
    const [expanded, setExpanded] = useState(false);
    const editorRef = useRef<HTMLInputElement | null>(null);

    // A copy: the session mutates its state object in place, so a memo keyed
    // on that one object would never see a field change (a second import's
    // file name stayed the first one's); the view is new after each change.
    const st = { ...live.state() };

    // The viewport width, measured from the panel (see DEFAULT_VIEWPORT_W_PT).
    // A callback ref, because the empty state and the grid render different
    // root elements: each one is observed while it is mounted.
    const [viewW, setViewW] = useState(DEFAULT_VIEWPORT_W_PT);
    const observer = useRef<ResizeObserver | null>(null);
    // eslint-disable-next-line no-restricted-syntax -- a callback ref: a new one on a render would disconnect the observer and observe again (ADR 229)
    const rootRef = useCallback((el: HTMLDivElement | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!el || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver((entries) => {
        const width = entries[entries.length - 1]?.contentRect.width ?? 0;
        if (width <= 0) return; // hidden (a collapsed dock): keep the last size
        const next = Math.max(
          MIN_VIEWPORT_W_PT,
          Math.floor(width / PX_PER_PT) - SURFACE_BORDER_PX,
        );
        setViewW((prev) => (prev === next ? prev : next));
      });
      ro.observe(el);
      observer.current = ro;
    }, []);
    useEffect(() => () => observer.current?.disconnect(), []);

    // One status line for answers that used to reach only the log: copy and
    // paste (posted by the session, whichever caller asked), a refused fill
    // and an edit that did not commit.
    const [notice, setNotice] = useState<SessionNotice | null>(() =>
      live.notice(),
    );
    useEffect(() => {
      const sub = session.onNotice(setNotice);
      return () => sub.dispose();
    }, []);
    const showError = (text: string) =>
      setNotice((prev) => ({ text, tone: "error", seq: (prev?.seq ?? 0) + 1 }));

    // Find and replace in the sheet (the one home for find): Cmd+F, "Find in
    // sheet…" and "Find & replace…" focus the field (they bump
    // `findRequest`); Enter / Next select + reveal the next match after the
    // active cell (in this grid AND in-frame). Replace, the match toggles
    // and the full hit list sit under "Replace and options".
    const [findText, setFindText] = useState("");
    const [findStatus, setFindStatus] = useState<string | null>(null);
    const [replacement, setReplacement] = useState("");
    const [matchCase, setMatchCase] = useState(false);
    const [entireCell, setEntireCell] = useState(false);
    const [inFormulas, setInFormulas] = useState(false);
    const [hits, setHits] = useState<FindMatch[] | null>(null);
    const [findMsg, setFindMsg] = useState<string | null>(null);
    const findInputRef = useRef<HTMLInputElement | null>(null);
    useEffect(() => {
      if (st.findRequest > 0) findInputRef.current?.focus();
    }, [st.findRequest]);
    const findOpts = { matchCase, entireCell, inFormulas };
    const runFind = (backwards: boolean) => {
      const hit = session.findNext(findText, findOpts, backwards);
      setFindStatus(
        hit
          ? `${columnLabel(hit.col)}${hit.row + 1}`
          : findText
            ? t(M.noMatch)
            : null,
      );
    };
    const onFindAll = () => {
      if (!findText) return;
      const found = session.findAll(findText, findOpts, "sheet");
      setHits(found);
      setFindMsg(t(M.matches, { count: found.length }));
    };
    const onReplaceAll = () => {
      if (!findText) return;
      const res = session.replaceAll(findText, replacement, findOpts, "sheet");
      setHits(null); // stale after a replace
      setFindMsg(
        "error" in res
          ? res.error
          : t(res.skipped > 0 ? M.replacedSkipped : M.replaced, {
              occurrences: res.occurrences,
              cells: res.replacedCells,
              skipped: res.skipped,
            }),
      );
    };

    // ── Formula bar (S-04) — bound to the selected cell. The bar shows the
    // cell's re-enterable INPUT (formula or literal) and commits through the
    // journaled editCell lane. Autocomplete proposes engine-registry function
    // names for the token under the caret (no spreadsheet semantics in TS —
    // the names ARE the engine's, the matching is pure prefix). ──────────────
    const sel = st.gridSelection;
    // Wave 5 — the bar follows the ACTIVE cell (Tab/Enter walk inside a
    // multi-cell selection), not the selection's top-left.
    const active = sel ? live.activeCell() : null;
    const fbRow = active?.row ?? null;
    const fbCol = active?.col ?? null;
    // Direct Layout 31.02 — ONE draft for the bar and the cell editor. It
    // belongs to the cell it was started on: selecting another cell neither
    // writes nor drops it, the panel asks (`PendingSwitch`).
    const readOnly = isReadOnlySource(st.dataSource);
    const pending = isPendingSwitch(draft, st.activeSheet, active);
    const editor = draft && draft.inCell && !pending ? draft : null;
    const barCell = draft ?? active;
    /** Begin/continue the draft (on the selected cell when there is none). */
    const startDraft = (value: string) => {
      if (draft) setDraft({ ...draft, value });
      else if (fbRow !== null && fbCol !== null && st.activeSheet !== null)
        setDraft({
          sheet: st.activeSheet,
          row: fbRow,
          col: fbCol,
          value,
          inCell: false,
        });
    };
    const fbValue =
      draft?.value ??
      (fbRow !== null && fbCol !== null ? live.cellInputAt(fbRow, fbCol) : "");

    const fbInputRef = useRef<HTMLInputElement | null>(null);
    const [fbCaret, setFbCaret] = useState(0);
    const [activeCompletion, setActiveCompletion] = useState(0);

    // Completions for the token under the caret (pure prefix match over the
    // engine's registry table — empty when the token is empty / no engine).
    const functions: readonly FunctionEntry[] = st.engine
      ? live.functionList()
      : [];
    const token = completionTokenAt(fbValue, fbCaret);
    const completions: FunctionEntry[] =
      draft !== null && token.text.length > 0
        ? matchFunctions(functions, token.text)
        : [];
    // Keep the active index in range as the list shrinks/grows.
    const activeIdx =
      completions.length === 0
        ? 0
        : Math.min(activeCompletion, completions.length - 1);

    /** Write `d` to ITS cell (the journaled lane, one undoable step). A
     *  refused write keeps the draft on that cell and says so. */
    const applyDraft = (d: Omit<CellDraft, "inCell">): boolean => {
      if (session.editCell(d.sheet, d.row, d.col, d.value)) {
        setDraft(null);
        return true;
      }
      setDraft({ inCell: draft?.inCell ?? false, ...d });
      showError(t(M.refusedKept, { cell: draftAddress(d) }));
      return false;
    };
    const commitFormula = (value: string) => {
      if (draft) applyDraft({ ...draft, value });
      else if (fbRow !== null && fbCol !== null && st.activeSheet !== null)
        applyDraft({ sheet: st.activeSheet, row: fbRow, col: fbCol, value });
    };
    /** Back to the draft's cell, the draft kept (the switch cancelled). */
    const backToDraft = () => {
      if (!draft) return;
      if (draft.sheet !== st.activeSheet) session.setActiveSheet(draft.sheet);
      session.selectCell(draft.row, draft.col);
      fbInputRef.current?.focus();
    };

    const chooseCompletion = (entry: FunctionEntry) => {
      const next = applyCompletion(fbValue, token, entry.name);
      startDraft(next.value);
      setFbCaret(next.caret);
      // Restore focus + caret after the controlled re-render.
      requestAnimationFrame(() => {
        const el = fbInputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(next.caret, next.caret);
        }
      });
    };

    const onFormulaKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (completions.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveCompletion((i) => (i + 1) % completions.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveCompletion(
            (i) => (i - 1 + completions.length) % completions.length,
          );
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          chooseCompletion(completions[activeIdx]);
          return;
        }
      }
      if (e.key === "Enter") {
        e.preventDefault();
        // Enter accepts an open completion if one is highlighted by Tab/arrow
        // navigation; otherwise it commits the formula.
        commitFormula(fbValue);
      } else if (e.key === "Escape") {
        e.preventDefault();
        setDraft(null);
      }
    };

    const onFormulaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      startDraft(e.target.value);
      setFbCaret(e.target.selectionStart ?? e.target.value.length);
      setActiveCompletion(0);
    };

    // The engine-windowed scene for the current origin (null before import
    // or when windowing fails — the panel says so).
    const viewH = expanded
      ? expandedViewportHeight(VIEWPORT_H_PT)
      : embedded && props.height
        ? Math.max(
            60,
            Math.floor(props.height / PX_PER_PT) - EMBEDDED_CHROME_PX,
          )
        : VIEWPORT_H_PT;
    const scene: GridScene | null =
      st.activeSheet !== null
        ? live.gridScene(firstRow, firstCol, viewW, viewH)
        : null;

    // Keep the editor focused while open (focused again when it moves to
    // another cell).
    const editingAt = editor ? `${editor.row}:${editor.col}` : null;
    useEffect(() => {
      if (editingAt !== null) editorRef.current?.focus();
    }, [editingAt]);

    // Wave 5 — pointer gestures: press selects (shift extends) or grabs
    // the fill handle; a drag extends the selection / sizes the fill; the
    // release fills. The grid surface takes keyboard focus on press.
    const surfaceRef = useRef<HTMLDivElement | null>(null);
    const [fillDrag, setFillDrag] = useState<{
      source: GridSelection;
      target: GridSelection | null;
    } | null>(null);
    const selectDrag = useRef(false);
    const lastDragCell = useRef("");
    const pressed = useRef(false);
    const toPt = (e: React.MouseEvent<SVGSVGElement>): [number, number] =>
      svgPoint(e);

    const onSvgMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
      if (!scene || e.button !== 0) return;
      pressed.current = true;
      // No scroll: in a short panel it would move the cells under the pointer
      // before the press is read.
      surfaceRef.current?.focus({ preventScroll: true });
      const [xPt, yPt] = toPt(e);
      if (sel && hitFillHandle(scene, xPt, yPt)) {
        setFillDrag({ source: sel, target: null });
        return;
      }
      const hit = hitCell(scene, xPt, yPt);
      if (!hit) return;
      if (e.shiftKey && sel) session.extendSelection(hit.row, hit.col);
      else session.selectCell(hit.row, hit.col);
      selectDrag.current = true;
      lastDragCell.current = `${hit.row}:${hit.col}`;
    };

    const onSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
      if (!scene || (!fillDrag && !selectDrag.current)) return;
      const [xPt, yPt] = toPt(e);
      const hit = hitCell(scene, xPt, yPt);
      if (!hit) return;
      if (fillDrag) {
        setFillDrag({
          ...fillDrag,
          target: fillTarget(fillDrag.source, hit),
        });
      } else if (lastDragCell.current !== `${hit.row}:${hit.col}`) {
        lastDragCell.current = `${hit.row}:${hit.col}`;
        session.extendSelection(hit.row, hit.col);
      }
    };

    const endGesture = () => {
      selectDrag.current = false;
      if (fillDrag) {
        setFillDrag(null);
        if (fillDrag.target) {
          const r = session.fillSelectionTo(fillDrag.target, true);
          if (!r.ok) showError(t(M.cantFill, { reason: r.message }));
        }
      }
    };

    // A click with no press before it (keyboard-less harnesses) still selects.
    const onSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (pressed.current) {
        pressed.current = false;
        return;
      }
      if (!scene) return;
      const [xPt, yPt] = toPt(e);
      const hit = hitCell(scene, xPt, yPt);
      if (!hit) return;
      session.setGridSelection(hit.row, hit.col, 1, 1);
    };

    // Keep the active cell in the panel window: when it moves, the window
    // scrolls to show it (set while rendering, React's "storing information
    // from previous renders").
    const activeAt = active ? `${active.row}:${active.col}` : null;
    const [shownActive, setShownActive] = useState<string | null | undefined>(
      undefined,
    );
    if (shownActive !== activeAt) {
      setShownActive(activeAt);
      if (active && scene) {
        const next = scrollToShow(
          { firstRow, firstCol },
          fullyVisible(scene, viewW, viewH),
          active,
        );
        if (next.firstRow !== firstRow) setFirstRow(next.firstRow);
        if (next.firstCol !== firstCol) setFirstCol(next.firstCol);
      }
    }

    // Keys on the focused grid surface: the shared key map. Typing / F2
    // open the panel's own cell editor; everything else is the session's
    // (moves, Tab/Enter, Delete, Cmd+C/V/D/R/A/Z). A key the grid takes
    // stops here, so the host's shortcuts (Cmd+Z = document undo) do not
    // also fire.
    const onSurfaceKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (editor || e.target !== e.currentTarget) return;
      const action = gridKeyAction(e, null);
      if ((action.kind === "type" || action.kind === "edit") && active) {
        e.preventDefault();
        e.stopPropagation();
        // Read only: no editor. An open draft is reopened in its cell, never
        // replaced by a new one.
        if (readOnly || st.activeSheet === null) return;
        if (draft) {
          if (!pending) setDraft({ ...draft, inCell: true });
          return;
        }
        setDraft({
          sheet: st.activeSheet,
          row: active.row,
          col: active.col,
          value:
            action.kind === "type"
              ? action.ch
              : session.cellInputAt(active.row, active.col),
          inCell: true,
        });
        return;
      }
      // A move leaves an open draft where it is: the panel asks (31.02).
      if (session.handleGridKey(e, "keepEdit")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onSvgDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (!scene || st.activeSheet === null) return;
      const [xPt, yPt] = svgPoint(e);
      const hit = hitCell(scene, xPt, yPt);
      if (!hit) return;
      session.setGridSelection(hit.row, hit.col, 1, 1);
      if (readOnly) return;
      if (draft) {
        // The draft's own cell reopens it; another cell asks first.
        if (draft.row === hit.row && draft.col === hit.col)
          setDraft({ ...draft, inCell: true });
        return;
      }
      // The re-enterable input (a formula shows as its formula).
      setDraft({
        sheet: st.activeSheet,
        row: hit.row,
        col: hit.col,
        value: session.cellInputAt(hit.row, hit.col),
        inCell: true,
      });
    };

    const commitEditor = (then?: AdvanceDir) => {
      if (!editor) return;
      if (!applyDraft(editor)) return;
      if (then) {
        session.handleGridKey({
          key: then === "right" || then === "left" ? "Tab" : "Enter",
          shiftKey: then === "left" || then === "up",
        });
        surfaceRef.current?.focus();
      }
    };

    const onEditorKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitEditor(e.shiftKey ? "up" : "down");
      } else if (e.key === "Tab") {
        e.preventDefault();
        commitEditor(e.shiftKey ? "left" : "right");
      } else if (e.key === "Escape") {
        e.preventDefault();
        setDraft(null);
        surfaceRef.current?.focus();
      }
    };

    // No engine / sheet yet — the honest empty state (import in Workbook).
    if (st.activeSheet === null || !scene) {
      return (
        <div
          ref={rootRef}
          data-sheet-panel="grid"
          style={{ padding: space[3] }}
        >
          <div style={kicker}>{t(M.kicker)}</div>
          <p data-grid-empty style={{ ...note, marginTop: 0 }}>
            {st.bootError
              ? t(M.bootError, { error: st.bootError })
              : t(M.empty)}
          </p>
          {!st.bootError && !embedded && (
            <button
              type="button"
              data-grid-new
              onClick={() => void session.newWorkbook()}
              style={{ ...scrollBtn, marginTop: space[2] }}
            >
              {t(M.newWorkbook)}
            </button>
          )}
        </div>
      );
    }

    const svg = svgOf(
      fillDrag?.target ? { ...scene, fillPreview: fillDrag.target } : scene,
    );
    const wPx = (scene.viewport.xOffsets.at(-1) ?? 0) * PX_PER_PT;
    const hPx = (scene.viewport.yOffsets.at(-1) ?? 0) * PX_PER_PT;

    // The editor overlay rect (content-space pt → px), or null.
    const edRect = editor
      ? cellEditorRect(scene, editor.row, editor.col)
      : null;

    // The embedded grid's sheet tabs, and the consumer's ranges on the
    // active sheet as one tinted rect per visible cell.
    const sheetTabs = embedded
      ? live.sheets().filter((x) => (x.state ?? "visible") === "visible")
      : [];
    const activeName = sheetTabs.find((x) => x.id === st.activeSheet)?.name;
    const tints: [number, number, number, number, string][] = [];
    for (const r of embedded?.ranges ?? []) {
      if (r.sheet !== activeName) continue;
      const vp = scene.viewport;
      const rows =
        vp.rowIndices ??
        Array.from({ length: vp.rows }, (_, i) => vp.firstRow + i);
      const cols =
        vp.colIndices ??
        Array.from({ length: vp.cols }, (_, i) => vp.firstCol + i);
      for (const row of rows) {
        if (row < r.startRow || row > r.endRow) continue;
        for (const col of cols) {
          if (col < r.startCol || col > r.endCol) continue;
          const rect = cellRect(vp, row, col);
          if (rect) tints.push([...rect, ROLE_TINT[r.role ?? "value"]]);
        }
      }
    }

    return (
      <div
        ref={rootRef}
        data-sheet-panel="grid"
        data-grid-expanded={expanded ? "" : undefined}
        style={{
          padding: space[3],
          display: "flex",
          flexDirection: "column",
          gap: space[2],
          ...(expanded ? EXPANDED : {}),
        }}
      >
        {!embedded && <div style={kicker}>{t(M.kicker)}</div>}
        {!embedded && <SourceLine state={st} />}
        {readOnly && (
          <p data-grid-read-only role="note" style={{ ...note, marginTop: 0 }}>
            {t(M.readOnly)}
          </p>
        )}

        {/* Formula bar (S-04) — bound to the selected cell; autocompletes
            engine-registry function names. Disabled until a cell is selected. */}
        <div data-sheet-formula-bar style={formulaBarRow}>
          <span data-formula-cellref style={cellRefBadge}>
            {barCell ? draftAddress(barCell) : "—"}
          </span>
          <input
            ref={fbInputRef}
            data-formula-input
            data-formula-draft={draft ? draftAddress(draft) : undefined}
            type="text"
            value={fbValue}
            aria-label={
              barCell
                ? t(M.formulaFor, { cell: draftAddress(barCell) })
                : t(M.formulaPlaceholder)
            }
            disabled={barCell === null || readOnly}
            placeholder={fbRow === null ? t(M.formulaPlaceholder) : "="}
            onChange={onFormulaChange}
            onKeyDown={onFormulaKey}
            onSelect={(e) =>
              setFbCaret(e.currentTarget.selectionStart ?? fbValue.length)
            }
            style={{
              ...formulaInput,
              opacity: barCell === null || readOnly ? 0.6 : 1,
            }}
          />
          {completions.length > 0 && (
            <ul data-formula-completions style={completionList}>
              {completions.map((entry, i) => (
                <li key={entry.name}>
                  <button
                    type="button"
                    data-formula-completion={entry.name}
                    // mousedown (not click) so the choice lands before the
                    // input's blur tears the list down.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      chooseCompletion(entry);
                    }}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: space[2],
                      width: "100%",
                      textAlign: "left",
                      font: `12px ${font.mono}`,
                      color: "var(--pg-fg)",
                      background: i === activeIdx ? color.primarySoft : "none",
                      border: "none",
                      padding: "4px 8px",
                      cursor: "pointer",
                    }}
                  >
                    <span>{entry.name}</span>
                    <span style={{ color: "var(--pg-muted-fg)" }}>
                      {arityHint(entry)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {pending && draft && (
          <PendingSwitch
            draft={draft}
            onApply={() => void applyDraft(draft)}
            onDiscard={() => setDraft(null)}
            onBack={backToDraft}
          />
        )}

        {/* Find and replace in the sheet (Wave 5; the one home for find). */}
        {!embedded && (
          <>
            <div
              data-grid-find
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: space[1],
              }}
            >
              <input
                ref={findInputRef}
                data-find-input
                data-sheet-find-needle
                type="text"
                value={findText}
                placeholder={t(M.findPlaceholder)}
                aria-label={t(M.findPlaceholder)}
                onChange={(e) => {
                  setFindText(e.target.value);
                  setFindStatus(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runFind(e.shiftKey);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    surfaceRef.current?.focus();
                  }
                }}
                style={{ ...formulaInput, flex: "1 1 120px", minWidth: 0 }}
              />
              <button
                type="button"
                data-find-prev
                disabled={!findText}
                title={findText ? t(M.prevTitle) : t(M.typeFirst)}
                onClick={() => runFind(true)}
                style={scrollBtn}
              >
                {t(M.prev)}
              </button>
              <button
                type="button"
                data-find-next
                disabled={!findText}
                title={findText ? t(M.nextTitle) : t(M.typeFirst)}
                onClick={() => runFind(false)}
                style={scrollBtn}
              >
                {t(M.next)}
              </button>
              <button
                type="button"
                data-sheet-find
                disabled={!findText}
                title={findText ? t(M.findAllTitle) : t(M.typeFirst)}
                onClick={onFindAll}
                style={scrollBtn}
              >
                {t(M.findAll)}
              </button>
              {findStatus && (
                <span
                  data-find-status
                  style={{
                    alignSelf: "center",
                    font: `11px ${font.sans}`,
                    color: "var(--pg-muted-fg)",
                  }}
                >
                  {findStatus}
                </span>
              )}
            </div>
            <Disclosure
              summary={t(M.replaceOptions)}
              data-sheet-replace-section
              style={{ font: `12px ${font.sans}` }}
              summaryStyle={{ color: color.mutedFg }}
            >
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: space[1],
                  marginTop: space[1],
                }}
              >
                <input
                  data-sheet-find-replacement
                  type="text"
                  value={replacement}
                  onChange={(e) => setReplacement(e.target.value)}
                  placeholder={t(M.replaceWith)}
                  aria-label={t(M.replaceWith)}
                  style={{ ...formulaInput, flex: "1 1 120px", minWidth: 0 }}
                />
                <button
                  type="button"
                  data-sheet-replace-all
                  disabled={!findText}
                  title={findText ? t(M.replaceAllTitle) : t(M.typeFirst)}
                  onClick={onReplaceAll}
                  style={scrollBtn}
                >
                  {t(M.replaceAll)}
                </button>
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: space[2],
                  marginTop: space[1],
                }}
              >
                {(
                  [
                    [
                      "data-sheet-find-case",
                      t(M.matchCase),
                      matchCase,
                      setMatchCase,
                    ],
                    [
                      "data-sheet-find-entire",
                      t(M.entireCell),
                      entireCell,
                      setEntireCell,
                    ],
                    [
                      "data-sheet-find-formulas",
                      t(M.inFormulas),
                      inFormulas,
                      setInFormulas,
                    ],
                  ] as const
                ).map(([attr, label, checked, set]) => (
                  <Checkbox
                    key={attr}
                    label={label}
                    checked={checked}
                    onChange={set}
                    labelProps={{
                      style: {
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        color: "var(--pg-fg)",
                      },
                    }}
                    inputProps={{ [attr]: true }}
                  />
                ))}
              </div>
            </Disclosure>
            {findMsg && (
              <p
                data-sheet-find-msg
                role="status"
                style={{
                  ...note,
                  marginTop: 0,
                  color: "var(--pg-fg)",
                  fontSize: 12,
                }}
              >
                {findMsg}
              </p>
            )}
            {hits && hits.length > 0 && (
              <ul
                data-sheet-find-hits
                style={{
                  listStyle: "none",
                  margin: 0,
                  padding: 0,
                  maxHeight: 160,
                  overflowY: "auto",
                  border: "1px solid var(--pg-border)",
                  borderRadius: radius.sm,
                }}
              >
                {hits.map((h, i) => (
                  <li key={`${h.sheet}:${h.row}:${h.col}:${i}`}>
                    <button
                      type="button"
                      data-sheet-find-hit={`${h.row}:${h.col}`}
                      onClick={() => session.goToCell(h.sheet, h.row, h.col)}
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        font: `12px ${font.sans}`,
                        color: "var(--pg-fg)",
                        background: "none",
                        border: "none",
                        padding: "3px 6px",
                        cursor: "pointer",
                      }}
                    >
                      <span
                        style={{
                          fontFamily: font.mono,
                          fontSize: 11,
                        }}
                      >
                        {columnLabel(h.col)}
                        {h.row + 1}
                      </span>{" "}
                      {h.excerpt}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {/* Scroll controls — one row/col per step; the engine re-windows. */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: space[1],
          }}
        >
          <button
            type="button"
            data-grid-scroll="up"
            aria-label={t(M.scrollUp)}
            title={t(M.scrollUp)}
            onClick={() => setFirstRow((r) => Math.max(0, r - 1))}
            style={scrollBtn}
          >
            ↑
          </button>
          <button
            type="button"
            data-grid-scroll="down"
            aria-label={t(M.scrollDown)}
            title={t(M.scrollDown)}
            onClick={() => setFirstRow((r) => r + 1)}
            style={scrollBtn}
          >
            ↓
          </button>
          <button
            type="button"
            data-grid-scroll="left"
            aria-label={t(M.scrollLeft)}
            title={t(M.scrollLeft)}
            onClick={() => setFirstCol((c) => Math.max(0, c - 1))}
            style={scrollBtn}
          >
            ←
          </button>
          <button
            type="button"
            data-grid-scroll="right"
            aria-label={t(M.scrollRight)}
            title={t(M.scrollRight)}
            onClick={() => setFirstCol((c) => c + 1)}
            style={scrollBtn}
          >
            →
          </button>
          <span
            data-grid-origin
            style={{
              alignSelf: "center",
              font: `11px ${font.mono}`,
              color: "var(--pg-muted-fg)",
            }}
          >
            R{firstRow} C{firstCol}
          </span>
          {/* K-6 / S-14 — copy the selected range / paste at the anchor.
              Disabled until a cell is selected; the engine owns the values,
              host.clipboard the OS clipboard. */}
          <button
            type="button"
            data-grid-copy
            disabled={!sel}
            title={sel ? t(M.copyTitle) : t(M.copyFirst)}
            onClick={() => void session.copySelection()}
            style={{ ...scrollBtn, marginLeft: space[2] }}
          >
            {t(M.copy)}
          </button>
          <button
            type="button"
            data-grid-paste
            disabled={!sel}
            title={sel ? t(M.pasteTitle) : t(M.pasteFirst)}
            onClick={() => void session.pasteAtSelection()}
            style={scrollBtn}
          >
            {t(M.paste)}
          </button>
          {!embedded && (
            <button
              type="button"
              data-grid-expand
              aria-pressed={expanded}
              title={t(M.expandTitle)}
              onClick={() => setExpanded((on) => !on)}
              style={{ ...scrollBtn, marginLeft: space[2] }}
            >
              {expanded ? t(M.collapse) : t(M.expand)}
            </button>
          )}
        </div>

        {notice && (
          <p
            key={notice.seq}
            data-grid-notice={notice.tone}
            role={notice.tone === "error" ? "alert" : "status"}
            style={{
              margin: 0,
              font: `12px ${font.sans}`,
              color:
                notice.tone === "error"
                  ? "var(--status-error)"
                  : "var(--pg-muted-fg)",
            }}
          >
            {notice.text}
          </p>
        )}

        {/* The grid surface: the engine-windowed SVG + the cell editor,
            on paper (the cells keep the workbook's colours). */}
        <div
          data-grid-surface
          ref={surfaceRef}
          tabIndex={0}
          onKeyDown={onSurfaceKey}
          style={{
            position: "relative",
            width: wPx,
            maxWidth: "100%",
            height: hPx,
            border: "1px solid var(--pg-border)",
            borderRadius: radius.sm,
            background: paper.surface,
            colorScheme: "light",
            overflow: "hidden",
          }}
        >
          <svg
            data-grid-svg-root
            width={wPx}
            height={hPx}
            viewBox={`0 0 ${scene.viewport.xOffsets.at(-1) ?? 0} ${
              scene.viewport.yOffsets.at(-1) ?? 0
            }`}
            onClick={onSvgClick}
            onMouseDown={onSvgMouseDown}
            onMouseMove={onSvgMouseMove}
            onMouseUp={endGesture}
            onMouseLeave={endGesture}
            onDoubleClick={onSvgDoubleClick}
            style={{ display: "block", cursor: "cell" }}
            // The pure helper already produced the inner SVG; we re-host its
            // body so the React handlers attach. dangerouslySetInnerHTML is
            // the body the engine+helper produced (already XML-escaped).
            // Trusted Types (editor ADR 240): the engine's own render is
            // the policy's input, re-hosted as is.
            dangerouslySetInnerHTML={{
              __html: trustedHtml("paged-sheet-grid", innerOf, svg),
            }}
          />
          {tints.length > 0 && (
            <svg
              data-grid-ranges
              aria-hidden
              width={wPx}
              height={hPx}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                pointerEvents: "none",
              }}
            >
              {tints.map(([x, y, w, h, fill], i) => (
                <rect
                  key={i}
                  x={x * PX_PER_PT}
                  y={y * PX_PER_PT}
                  width={w * PX_PER_PT}
                  height={h * PX_PER_PT}
                  fill={fill}
                />
              ))}
            </svg>
          )}
          {editor && edRect && (
            <input
              ref={editorRef}
              data-grid-editor
              type="text"
              value={editor.value}
              onChange={(e) => setDraft({ ...editor, value: e.target.value })}
              onKeyDown={onEditorKey}
              style={{
                ...editorInput,
                left: edRect[0] * PX_PER_PT,
                top: edRect[1] * PX_PER_PT,
                width: edRect[2] * PX_PER_PT,
                height: edRect[3] * PX_PER_PT,
              }}
            />
          )}
        </div>

        {embedded && sheetTabs.length > 1 && (
          <div data-grid-sheet-tabs style={{ display: "flex", gap: space[1] }}>
            {sheetTabs.map((sh) => (
              <button
                key={sh.id}
                type="button"
                data-grid-sheet-tab={sh.name}
                aria-pressed={sh.id === st.activeSheet}
                onClick={() => session.setActiveSheet(sh.id)}
                style={{
                  ...scrollBtn,
                  fontWeight: sh.id === st.activeSheet ? 600 : 400,
                }}
              >
                {sh.name}
              </button>
            ))}
          </div>
        )}

        {/* S-01/S-02 honesty: this is the interim panel grid, not the
            in-frame sheets-mode surface (still SDK-blocked). */}
        {!embedded && (
          <>
            <p data-grid-honesty style={{ ...note, marginTop: 0 }}>
              {t(M.honesty)}
            </p>
            <About style={{ marginTop: 0 }}>{t(M.about)}</About>
          </>
        )}
      </div>
    );
  }
  return GridPanel;
}

/** A pointer position over the grid's SVG in content-space pt. The SVG
 *  renders at PX_PER_PT; when an ancestor scales it (the workbook editor
 *  inside a frame surface, which the host transforms by the zoom), the
 *  rendered width over the CSS width undoes that scale too. */
function svgPoint(e: React.MouseEvent<SVGSVGElement>): [number, number] {
  const rect = e.currentTarget.getBoundingClientRect();
  const css = Number(e.currentTarget.getAttribute?.("width"));
  const scale = rect.width > 0 && css > 0 ? css / rect.width : 1;
  return [
    ((e.clientX - rect.left) * scale) / PX_PER_PT,
    ((e.clientY - rect.top) * scale) / PX_PER_PT,
  ];
}

const scrollBtn: CSSProperties = {
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "2px 8px",
  cursor: "pointer",
};

/** The paper's colours for what has no colour of its own; a cell's stored
 *  font colour and fill still win (the scene's styles). */
const GRID_SVG_OPTIONS = {
  ...DEFAULT_GRID_SVG_OPTIONS,
  gridColor: paper.rule,
  textColor: paper.ink,
  selectionColor: paper.selection,
  selectionFill: paper.selectionWash,
};

/** The SVG string of a scene, built once per scene. The session memoises
 *  the scene until the next change signal, so a re-render that changed
 *  nothing in the grid (a formula-bar keystroke, a completion move)
 *  reuses the string instead of re-serialising every cell. */
const svgCache = new WeakMap<GridScene, string>();
function svgOf(scene: GridScene): string {
  let svg = svgCache.get(scene);
  if (svg === undefined) {
    svg = gridSceneToSvg(scene, GRID_SVG_OPTIONS);
    svgCache.set(scene, svg);
  }
  return svg;
}

/** Strip the outer `<svg …>…</svg>` wrapper produced by `gridSceneToSvg`,
 *  yielding just the body so the panel can re-host it inside a React-owned
 *  `<svg>` that carries the click handlers. Pure string surgery on the
 *  helper's own output (always `<svg …>BODY</svg>`). */
function innerOf(svg: string): string {
  const start = svg.indexOf(">");
  const end = svg.lastIndexOf("</svg>");
  if (start < 0 || end < 0 || end <= start) return "";
  // The body takes no pointer events: the outer <svg> is the target of
  // every press. The body is rebuilt on each selection change, and a
  // browser counts a double-click only when both presses hit the same
  // node, so a press on a cell's replaced <rect> never made a dblclick.
  return `<g pointer-events="none">${svg.slice(start + 1, end)}</g>`;
}
