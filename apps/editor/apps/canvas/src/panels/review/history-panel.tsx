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

// Editor ADR 285 — the History panel (Direct Layout 22.07, Document ▸
// History). Three views on one tab row:
//
//   · DOCUMENT: the document's undo timeline (engine ADR 1030), oldest
//     first under the day each step was written, the current one marked.
//     A step says what it did, the story it edited, the text it touched
//     and the page it is on (the undo entries of engine ADR 1394);
//     consecutive typing in one story is one burst row ("Type “…” · 4
//     edits") that opens into its single steps, each a state of its own.
//     "Find an edit or page" narrows the steps. Choosing a row does not
//     move the document: it marks the edits a return would undo (or redo),
//     brings the step's page into view and says what will happen; Return
//     here goes there in ONE engine round trip, Cancel leaves everything as
//     it was.
//   · IMAGE: while an edit context that keeps its own history is active
//     (the image module's pixel journal), its steps, through the context's
//     `historySteps`, chosen and confirmed the same way. The panel opens on
//     this view while such a context is active, so it says which history
//     an undo concerns.
//   · SNAPSHOTS: named states of this session. Restoring one is ONE new
//     undo step (`restoreTo`), so a restore is itself undoable and the
//     steps it went back over stay recoverable. When the editor keeps its
//     document in the local library (ADR 180), a snapshot is also saved
//     there as a version and outlives the session; the view says which.
//
// The depth is set in Settings ▸ History and storage; the timeline shows
// it and links there.
//
// WINDOWED. A timeline is as long as its depth (10,000 steps; an edit
// context's own history has no bound), so only the rows in view are in
// the DOM, by fixed-row arithmetic (`scrollToShowRow`): each row is a list
// item that says its place (`aria-posinset` of `aria-setsize`), the
// current step's row is always in the DOM and is scrolled into view when
// the current step changes, and Up / Down / Home / End move focus along
// the rows.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import {
  CockpitBtn,
  PanelToolbar,
  ToolbarBtn,
  commitSave,
  currentLibraryDocument,
  getLibrary,
  SETTINGS_COMMAND,
  useCollection,
  useOptionalEditContextStack,
  usePaged,
  useRegistries,
  type PanelProps,
} from "@paged-media/shell";
import type { EditContextHistory } from "@paged-media/plugin-api";
import type { PageSummary, StorySummary, UndoLog } from "@paged-media/client";
import {
  color,
  font,
  NoResults,
  scrollToShowRow,
  status,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { keepCheckpoint } from "../../checkpoints/checkpoints";
import { pageDoorsOf } from "../../plugins/plugin-pages";
import { historyStoreOf, type HistorySnapshot } from "./history-store";
import {
  clip,
  historyRows,
  laterSteps,
  type HistoryNames,
  type HistoryRow,
  type HistoryStep,
  type HistoryWords,
} from "./history-rows";
import { stepText } from "./history-steps";

// The depth setting and its control live in ./history-depth, shared with
// Settings ▸ History and storage (Direct Layout PN-2, the brief's 22.07).
export {
  applyHistoryDepthPreference,
  HISTORY_DEPTH_KEY,
  HISTORY_DEPTH_SETTING,
} from "./history-depth";
export { stepText } from "./history-steps";

const M = defineMessages("app.historyPanel", {
  noDocument: "No document loaded.",
  opened: "Opened document",
  openedEvicted: "Older steps were dropped (history depth)",
  contextOrigin: "Before the first step",
  contextTitle: "Steps of the edited item",
  newSnapshot: "New snapshot",
  snapshotName: "Snapshot {n}",
  snapshots: "Snapshots",
  restoreSnapshot: "Restore {name}",
  restoreLabel: "Restore {name}",
  deleteSnapshot: "Delete snapshot {name}",
  unreachable: "No longer in this session's history",
  current: "Current state",
  goTo: "Go back to the state after {label}",
  goForward: "Redo up to {label}",
  empty: "No steps yet. Every change appears here.",
  depthShown: "History depth: {count, plural, one {# step} other {# steps}}",
  depthSettings: "Change in Settings…",
  shown: "Showing the newest {shown} of {total} steps",
  steps: "History steps",
  views: "History",
  document: "Document",
  image: "Image",
  noImage: "No image is being edited: its steps are listed here while it is.",
  find: "Find an edit or page",
  noMatch: "No edit or page matches “{query}”.",
  today: "Today",
  yesterday: "Yesterday",
  typed: "Type “{text}”",
  deleted: "Delete text",
  edits: "{count, plural, one {# edit} other {# edits}}",
  page: "p. {folio}",
  open: "Show the single steps",
  close: "Fold the single steps",
  undoNote:
    "Returning here will undo {count, plural, one {# later edit} other {# later edits}}. You can redo them until the next change.",
  redoNote:
    "Returning here will redo {count, plural, one {# edit} other {# edits}}.",
  returnHere: "Return here",
  cancel: "Cancel",
  storage: "Snapshot storage",
  storageSession: "This session",
  storageLibrary: "This session and the local library",
  noSnapshots:
    "No snapshots yet. New snapshot names the current state so you can come back to it.",
});

type View = "document" | "image" | "snapshots";

type Snap = { key: string; value: EditContextHistory | null };
const contextSnaps = new WeakMap<object, Snap>();

/** The active context's history as a stable snapshot: the same object
 *  until its lists change (what `useSyncExternalStore` needs). */
function readContextHistory(
  owner: {
    historySteps?: () => EditContextHistory | null;
  } | null,
): EditContextHistory | null {
  if (!owner?.historySteps) return null;
  const value = owner.historySteps() ?? null;
  const key = value ? JSON.stringify([value.undo, value.redo]) : "null";
  const prev = contextSnaps.get(owner);
  if (prev && prev.key === key) return prev.value;
  contextSnaps.set(owner, { key, value });
  return value;
}

const noop = () => () => {};

export function HistoryPanel(_props: PanelProps) {
  const strings = useStrings();
  const editor = usePaged();
  const store = historyStoreOf(editor.client);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const stack = useOptionalEditContextStack();
  const owner = stack?.activeContribution ?? null;
  const context = useSyncExternalStore(
    owner?.onDidChangeHistory
      ? (l: () => void) => owner.onDidChangeHistory!(l)
      : noop,
    () => readContextHistory(owner),
    () => readContextHistory(owner),
  );
  const [view, setView] = useState<View>(context ? "image" : "document");
  // Entering a context that keeps its own history shows it; leaving it
  // returns to the document (adjusted during render, as React adjusts
  // state to a changed input).
  const hasContext = context !== null;
  const [seenContext, setSeenContext] = useState(hasContext);
  if (seenContext !== hasContext) {
    setSeenContext(hasContext);
    setView(hasContext ? "image" : "document");
  }

  const log = state.log;
  if (!editor.document.handle && !context) {
    return (
      <div
        data-history-panel
        style={{ padding: 12, color: "var(--pg-text-secondary)" }}
      >
        {strings.t(M.noDocument)}
      </div>
    );
  }

  const onNewSnapshot = () => {
    const name = strings.t(M.snapshotName, { n: state.snapshots.length + 1 });
    store.takeSnapshot(name);
    void keepInLibrary(editor, name);
  };
  const shown: View = view === "image" && !context ? "document" : view;

  return (
    <div
      data-history-panel
      data-history-source={shown === "image" ? "context" : "document"}
      data-history-view={shown}
      style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      <PanelToolbar>
        <TabList
          label={strings.t(M.views)}
          style={{ display: "flex", gap: 4, flex: 1 }}
        >
          {(["document", "image", "snapshots"] as const).map((v) => (
            <Tab
              key={v}
              selected={shown === v}
              disabled={v === "image" && !context}
              title={
                v === "image" && !context ? strings.t(M.noImage) : undefined
              }
              data-history-tab={v}
              onClick={() => setView(v)}
              style={{
                border: 0,
                borderRadius: 5,
                padding: "2px 8px",
                fontSize: 12,
                background: shown === v ? color.primarySoft : "transparent",
                color: shown === v ? color.fg : color.mutedFg,
                cursor: "pointer",
              }}
            >
              {strings.t(M[v])}
            </Tab>
          ))}
        </TabList>
        <ToolbarBtn
          icon="ui-plus"
          label={strings.t(M.newSnapshot)}
          testId="history-new-snapshot"
          onClick={shown === "image" || !log ? undefined : onNewSnapshot}
        />
      </PanelToolbar>
      {shown === "image" && context ? (
        <ContextSteps history={context} />
      ) : shown === "snapshots" ? (
        <SnapshotList snapshots={state.snapshots} />
      ) : (
        <DocumentSteps />
      )}
      {state.error ? (
        <div
          data-history-error
          role="status"
          style={{ padding: "4px 12px", color: status.error, fontSize: 11 }}
        >
          {state.error}
        </div>
      ) : null}
    </div>
  );
}

const rowStyle = (
  state: HistoryStep["state"],
  chosen: boolean,
  later: boolean,
) => ({
  display: "flex",
  flexDirection: "column" as const,
  justifyContent: "center",
  minWidth: 0,
  flex: 1,
  textAlign: "left" as const,
  padding: "0 12px 0 4px",
  border: 0,
  background: chosen
    ? "var(--pg-selected-ref)"
    : state === "current"
      ? color.primarySoft
      : "transparent",
  color: chosen
    ? "var(--pg-selected-ref-fg)"
    : state === "undone" || later
      ? color.mutedFg
      : color.fg,
  textDecoration: later ? "line-through" : undefined,
  fontFamily: font.sans,
  fontSize: 12,
  fontWeight: state === "current" ? 600 : 400,
  cursor: state === "current" ? "default" : "pointer",
});

/** One row's height, px: fixed, so the window is arithmetic. Two lines:
 *  what the step did, then its story, text and page. */
export const HISTORY_ROW_PX = 36;
/** Rows drawn above and below the window. */
const OVERSCAN = 8;
/** Rows drawn where nothing has a height (a DOM without layout). */
const FALLBACK_ROWS = 40;
/** The list's tallest: a slot that lets a panel grow with its content
 *  (the form column) would otherwise show, and so draw, every row. */
const LIST_MAX_HEIGHT = "60vh";

const scrollToShow = (index: number, top: number, windowPx: number) =>
  scrollToShowRow(index, top, windowPx, HISTORY_ROW_PX);

/** A row's words for its title: what it did and its details. */
const rowTitle = (r: HistoryStep) =>
  r.detail ? `${r.text} · ${r.detail}` : r.text;

/** The timeline's rows, windowed: the rows in view, a margin, and the
 *  current step's row. Choosing a row marks it; `onReturn` goes there. */
function StepList({
  rows,
  header,
  onReturn,
  onChoose,
  onToggle,
}: {
  rows: readonly HistoryRow[];
  header?: React.ReactNode;
  /** Go to the state `row` stands for. */
  onReturn: (row: HistoryStep) => Promise<void> | void;
  /** A row was chosen (the page it is on is brought into view). */
  onChoose?: (row: HistoryStep) => void;
  /** Open or fold a typing burst. */
  onToggle?: (burstId: string) => void;
}) {
  const strings = useStrings();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportPx, setViewportPx] = useState(0);
  // The row a key press moved to: focused once it is drawn (a new object
  // per press, so the same row can be asked for again).
  const [focusTo, setFocusTo] = useState<{ index: number } | null>(null);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const windowPx = viewportPx > 0 ? viewportPx : FALLBACK_ROWS * HISTORY_ROW_PX;

  // A chosen row the timeline no longer has (a new step, a jump
  // elsewhere) is no choice any more.
  const chosen =
    chosenKey === null
      ? null
      : (rows.find(
          (r): r is HistoryStep =>
            r.kind === "step" && r.key === chosenKey && r.state !== "current",
        ) ?? null);
  const later = chosen ? laterSteps(rows, chosen.key) : null;

  // The current step, scrolled into view when it changes (an undo, a
  // confirmed return, a new step) and once more when the list learns its
  // height — adjusted during render, the way React adjusts state to a
  // changed input.
  let currentIndex = -1;
  rows.forEach((r, i) => {
    if (r.kind === "step" && r.state === "current") currentIndex = i;
  });
  const currentKey =
    currentIndex >= 0
      ? `${rows[currentIndex]!.key}|${viewportPx > 0 ? "measured" : ""}`
      : null;
  const [seenCurrent, setSeenCurrent] = useState<string | null>(null);
  if (currentKey !== seenCurrent) {
    setSeenCurrent(currentKey);
    if (currentIndex >= 0)
      setScrollTop(scrollToShow(currentIndex, scrollTop, windowPx));
  }

  // The window: the rows in view and a margin; the current row and the
  // row focus is moving to stay in the DOM wherever the wheel went.
  const first = Math.max(0, Math.floor(scrollTop / HISTORY_ROW_PX) - OVERSCAN);
  const last = Math.min(
    rows.length,
    Math.ceil((scrollTop + windowPx) / HISTORY_ROW_PX) + OVERSCAN,
  );
  const drawn = new Set<number>();
  for (let i = first; i < last; i++) drawn.add(i);
  const chosenIndex = chosen ? rows.indexOf(chosen) : -1;
  for (const i of [currentIndex, chosenIndex, focusTo?.index ?? -1])
    if (i >= 0 && i < rows.length) drawn.add(i);
  const indices = [...drawn].sort((x, y) => x - y);

  // The DOM scroll follows the state (the current step moved, a key).
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && Math.abs(el.scrollTop - scrollTop) > 1) el.scrollTop = scrollTop;
  }, [scrollTop]);

  // The window's height, from layout.
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setViewportPx(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (focusTo === null) return;
    listRef.current
      ?.querySelector<HTMLElement>(
        `[data-history-index="${focusTo.index}"] [data-history-row]`,
      )
      ?.focus({ preventScroll: true });
  }, [focusTo]);

  const choosable = (r: HistoryRow | undefined) =>
    r?.kind === "step" && !r.disabled && !r.burst?.open;

  // Up / Down / Home / End move focus along the rows (a day heading or a
  // row that cannot be gone to is stepped over); Tab still walks the rows
  // in view.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowUp"
          ? -1
          : e.key === "Home"
            ? 1
            : e.key === "End"
              ? -1
              : 0;
    if (step === 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-history-index]",
    );
    let i =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? rows.length - 1
          : Number(from?.dataset.historyIndex ?? currentIndex) + step;
    while (i >= 0 && i < rows.length && !choosable(rows[i])) i += step;
    if (i < 0 || i >= rows.length) return;
    e.preventDefault();
    setFocusTo({ index: i });
    setScrollTop((top) => scrollToShow(i, top, windowPx));
  };

  const choose = (row: HistoryStep) => {
    if (row.state === "current") {
      setChosenKey(null);
      return;
    }
    setChosenKey(row.key);
    onChoose?.(row);
  };

  const confirm = async (row: HistoryStep) => {
    setBusy(true);
    await onReturn(row);
    setBusy(false);
    setChosenKey(null);
  };

  return (
    <div
      data-history-steps
      style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      {header}
      <div
        ref={listRef}
        role="list"
        aria-label={strings.t(M.steps)}
        data-history-list
        data-history-count={rows.length}
        style={{ overflow: "auto", minHeight: 0, maxHeight: LIST_MAX_HEIGHT }}
        onKeyDown={onKeyDown}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <div
          role="none"
          style={{ height: rows.length * HISTORY_ROW_PX, position: "relative" }}
        >
          {indices.map((index) => {
            const row = rows[index]!;
            const place = {
              position: "absolute" as const,
              left: 0,
              right: 0,
              top: index * HISTORY_ROW_PX,
              height: HISTORY_ROW_PX,
            };
            if (row.kind === "day")
              return (
                <div
                  key={row.key}
                  role="listitem"
                  aria-posinset={index + 1}
                  aria-setsize={rows.length}
                  data-history-index={index}
                  data-history-day={row.label}
                  style={{
                    ...place,
                    display: "flex",
                    alignItems: "flex-end",
                    padding: "0 12px 4px",
                    fontSize: 11,
                    fontWeight: 600,
                    color: color.mutedFg,
                  }}
                >
                  {row.label}
                </div>
              );
            const isChosen = chosen?.key === row.key;
            const isLater = later?.keys.has(row.key) ?? false;
            return (
              <div
                key={row.key}
                role="listitem"
                aria-posinset={index + 1}
                aria-setsize={rows.length}
                data-history-index={index}
                style={{ ...place, display: "flex", alignItems: "stretch" }}
              >
                <span
                  style={{
                    width: 18,
                    flex: "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    paddingLeft: row.inBurst ? 12 : 0,
                    boxSizing: "content-box",
                  }}
                >
                  {row.burst ? (
                    <button
                      type="button"
                      data-history-burst-toggle={row.burst.id}
                      aria-expanded={row.burst.open}
                      aria-label={strings.t(row.burst.open ? M.close : M.open)}
                      title={strings.t(row.burst.open ? M.close : M.open)}
                      tabIndex={-1}
                      onClick={() => onToggle?.(row.burst!.id)}
                      style={{
                        border: 0,
                        background: "transparent",
                        padding: 0,
                        color: color.mutedFg,
                        cursor: "pointer",
                        fontSize: 10,
                        transform: row.burst.open ? "rotate(90deg)" : undefined,
                      }}
                    >
                      ▶
                    </button>
                  ) : null}
                </span>
                <button
                  type="button"
                  data-history-row=""
                  data-history-origin={row.origin ? "" : undefined}
                  data-history-step={row.origin ? undefined : ""}
                  data-history-burst={row.burst ? row.burst.id : undefined}
                  data-history-in-burst={row.inBurst ? "" : undefined}
                  data-history-seq={row.seq}
                  data-history-state={row.state}
                  data-history-chosen={isChosen ? "" : undefined}
                  data-history-later={
                    isLater
                      ? later!.direction === "back"
                        ? "undo"
                        : "redo"
                      : undefined
                  }
                  aria-current={row.state === "current" ? "step" : undefined}
                  aria-pressed={isChosen}
                  aria-expanded={row.burst ? row.burst.open : undefined}
                  disabled={row.disabled}
                  title={
                    row.state === "current"
                      ? strings.t(M.current)
                      : row.state === "undone"
                        ? strings.t(M.goForward, { label: rowTitle(row) })
                        : strings.t(M.goTo, { label: rowTitle(row) })
                  }
                  style={rowStyle(row.state, isChosen, isLater)}
                  onClick={() =>
                    row.burst?.open ? onToggle?.(row.burst.id) : choose(row)
                  }
                >
                  <span
                    data-history-text
                    style={{
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {row.text}
                  </span>
                  {row.detail ? (
                    <span
                      data-history-detail
                      style={{
                        overflow: "hidden",
                        whiteSpace: "nowrap",
                        textOverflow: "ellipsis",
                        fontSize: 11,
                        fontWeight: 400,
                        color: isChosen ? "inherit" : color.mutedFg,
                      }}
                    >
                      {row.detail}
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {chosen && later ? (
        <div
          data-history-confirm
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            padding: "8px 12px",
            borderTop: `1px solid ${color.border}`,
          }}
        >
          <div data-history-note style={{ fontSize: 11, color: color.fg }}>
            {later.direction === "back"
              ? strings.t(M.undoNote, { count: later.count })
              : strings.t(M.redoNote, { count: later.count })}
          </div>
          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
            <CockpitBtn
              sm
              tone="soft"
              testId="history-cancel"
              onClick={() => setChosenKey(null)}
            >
              {strings.t(M.cancel)}
            </CockpitBtn>
            <CockpitBtn
              sm
              primary
              testId="history-return"
              disabled={busy}
              onClick={() => void confirm(chosen)}
            >
              {strings.t(M.returnHere)}
            </CockpitBtn>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The words of the document's rows, in the panel's language. */
function useHistoryWords(): HistoryWords {
  const strings = useStrings();
  const t = (k: string) => strings.t(k);
  const today = new Date();
  const dayOf = (d: Date) =>
    `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
  return {
    stepText: (step) => stepText(step, t),
    typed: (text) => strings.t(M.typed, { text }),
    deleted: () => strings.t(M.deleted),
    edits: (count) => strings.t(M.edits, { count }),
    page: (folio) => strings.t(M.page, { folio }),
    day: (at) => {
      const d = new Date(at);
      if (dayOf(d) === dayOf(today)) return strings.t(M.today);
      if (dayOf(d) === dayOf(yesterday)) return strings.t(M.yesterday);
      return d.toLocaleDateString(strings.locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    },
    origin: (reachable) => strings.t(reachable ? M.opened : M.openedEvicted),
  };
}

/** Stories by their opening words and pages by their folios. */
function useHistoryNames(): HistoryNames {
  const stories = useCollection<StorySummary>("stories");
  const pages = useCollection<PageSummary>("pages");
  const storyNames = new Map(
    (stories ?? []).map((s) => [
      s.selfId,
      s.excerpt ? clip(s.excerpt, 24) : "",
    ]),
  );
  const folios = new Map(
    (pages ?? []).map((p) => [p.selfId, p.name ?? String(p.index + 1)]),
  );
  return {
    story: (id) => storyNames.get(id) || null,
    folio: (id) => folios.get(id) ?? null,
  };
}

function DocumentSteps() {
  const strings = useStrings();
  const editor = usePaged();
  const store = historyStoreOf(editor.client);
  const { log } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const registries = useRegistries();
  const words = useHistoryWords();
  const names = useHistoryNames();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  if (!log) return null;
  const listedAll = log.undo.length === log.undoLen;
  const depth = (
    <DepthRow
      depth={log.depth}
      onSettings={() =>
        void registries.commands.invoke(SETTINGS_COMMAND, {
          page: "history",
          focus: "paged.history.depth",
        })
      }
    />
  );
  if (log.undo.length === 0 && log.redo.length === 0) {
    return (
      <>
        <div
          data-history-empty
          style={{ padding: 12, fontSize: 12, color: color.mutedFg }}
        >
          {strings.t(M.empty)}
        </div>
        {depth}
      </>
    );
  }
  const rows = historyRows(log, names, words, open, query);
  const hidden = query.trim() !== "" && rows.length === 0;
  const onReturn = (row: HistoryStep) => returnTo(store, log, row);
  return (
    <>
      <div style={{ padding: "6px 12px 4px" }}>
        <input
          ref={searchRef}
          type="search"
          data-history-find=""
          aria-label={strings.t(M.find)}
          placeholder={strings.t(M.find)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-[26px] w-full rounded-[6px] border border-input bg-transparent px-2 text-xs"
        />
      </div>
      {hidden ? (
        <NoResults
          attr="data-history-no-match"
          message={strings.t(M.noMatch, { query: query.trim() })}
          filters={[]}
          search={searchRef}
          onClear={() => setQuery("")}
        />
      ) : (
        <StepList
          rows={rows}
          onReturn={onReturn}
          onChoose={(row) => {
            if (row.pageId)
              void pageDoorsOf(editor.scope).pages.goToPage(row.pageId, "page");
          }}
          onToggle={(id) => {
            const next = new Set(open);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            setOpen(next);
          }}
          header={
            listedAll ? null : (
              <div
                style={{
                  padding: "3px 12px",
                  fontSize: 11,
                  color: color.mutedFg,
                }}
              >
                {strings.t(M.shown, {
                  shown: log.undo.length,
                  total: log.undoLen,
                })}
              </div>
            )
          }
        />
      )}
      {depth}
    </>
  );
}

/** Go to the state a document row stands for, in one round trip. */
async function returnTo(
  store: ReturnType<typeof historyStoreOf>,
  log: UndoLog,
  row: HistoryStep,
): Promise<void> {
  const t = row.target;
  if (t.side === "origin") return store.goToUndo(-1);
  if (t.side === "undo") {
    if (t.index === log.undo.length - 1) return;
    return store.goToUndo(t.index);
  }
  return store.goToRedo(t.index);
}

function DepthRow({
  depth,
  onSettings,
}: {
  depth: number | undefined;
  onSettings: () => void;
}) {
  const strings = useStrings();
  return (
    <div
      data-history-depth-row
      style={{
        display: "flex",
        gap: 8,
        alignItems: "center",
        padding: "6px 12px",
        fontSize: 11,
        color: color.mutedFg,
      }}
    >
      <span data-history-depth-value>
        {strings.t(M.depthShown, { count: depth ?? 10000 })}
      </span>
      <button
        type="button"
        data-history-depth-settings
        onClick={onSettings}
        style={{
          border: "none",
          background: "transparent",
          padding: 0,
          color: "var(--pg-link)",
          textDecoration: "underline",
          cursor: "pointer",
          font: "inherit",
        }}
      >
        {strings.t(M.depthSettings)}
      </button>
    </div>
  );
}

function SnapshotList({
  snapshots,
}: {
  snapshots: readonly HistorySnapshot[];
}) {
  const strings = useStrings();
  const editor = usePaged();
  const store = historyStoreOf(editor.client);
  // Read so the rows follow the timeline (reachability, the current one).
  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const kept =
    getLibrary(editor.scope) !== null &&
    currentLibraryDocument(editor.scope) !== null;
  return (
    <div data-history-snapshots style={{ paddingBottom: 4 }}>
      {snapshots.length === 0 ? (
        <div
          data-history-snapshots-empty
          style={{ padding: 12, fontSize: 12, color: color.mutedFg }}
        >
          {strings.t(M.noSnapshots)}
        </div>
      ) : null}
      {snapshots.map((s) => {
        const here = store.isCurrent(s);
        const reachable = store.reachable(s);
        return (
          <div
            key={s.id}
            data-history-snapshot={s.id}
            style={{ display: "flex", alignItems: "center" }}
          >
            <button
              type="button"
              data-history-snapshot-restore
              aria-current={here ? "step" : undefined}
              disabled={here || !reachable}
              title={
                reachable
                  ? strings.t(M.restoreSnapshot, { name: s.name })
                  : strings.t(M.unreachable)
              }
              style={{
                ...rowStyle(here ? "current" : "done", false, false),
                padding: "4px 12px",
              }}
              onClick={() =>
                void store.restoreSnapshot(
                  s.id,
                  strings.t(M.restoreLabel, { name: s.name }),
                )
              }
            >
              {s.name}
            </button>
            <ToolbarBtn
              icon="ui-x"
              label={strings.t(M.deleteSnapshot, { name: s.name })}
              onClick={() => store.deleteSnapshot(s.id)}
            />
          </div>
        );
      })}
      <div
        data-history-storage
        style={{
          display: "flex",
          gap: 8,
          padding: "6px 12px",
          fontSize: 11,
          color: color.mutedFg,
        }}
      >
        <span>{strings.t(M.storage)}</span>
        <span data-history-storage-value style={{ color: color.fg }}>
          {strings.t(kept ? M.storageLibrary : M.storageSession)}
        </span>
      </div>
    </div>
  );
}

function ContextSteps({ history }: { history: EditContextHistory }) {
  const strings = useStrings();
  const n = history.undo.length;
  const rows: HistoryStep[] = [
    {
      kind: "step",
      key: "origin",
      origin: true,
      target: { side: "origin" },
      text: strings.t(M.contextOrigin),
      detail: "",
      state: n === 0 ? "current" : "done",
      pageId: null,
      steps: 0,
    },
  ];
  history.undo.forEach((label, i) => {
    rows.push({
      kind: "step",
      key: `u${i}`,
      target: { side: "undo", index: i },
      text: label,
      detail: "",
      state: i === n - 1 ? "current" : "done",
      pageId: null,
      steps: 1,
    });
  });
  history.redo.forEach((label, i) => {
    rows.push({
      kind: "step",
      key: `r${i}`,
      target: { side: "redo", index: i },
      text: label,
      detail: "",
      state: "undone",
      pageId: null,
      steps: 1,
    });
  });
  const onReturn = (row: HistoryStep) => {
    const t = row.target;
    const delta =
      t.side === "origin"
        ? -n
        : t.side === "undo"
          ? -(n - 1 - t.index)
          : t.index + 1;
    if (delta !== 0) return history.step(delta) as Promise<void> | void;
  };
  return (
    <StepList
      rows={rows}
      onReturn={onReturn}
      header={
        <div
          style={{ padding: "4px 12px", fontSize: 11, color: color.mutedFg }}
        >
          {strings.t(M.contextTitle)}
        </div>
      }
    />
  );
}

/** ADR 180 — a snapshot is also a version in the local library, when the
 *  editor keeps this document there; never at the cost of the snapshot. It
 *  is a version of the layout that is open (ADR 1235), and never takes the
 *  place of one saved elsewhere since: then it is kept as a checkpoint. */
async function keepInLibrary(
  editor: ReturnType<typeof usePaged>,
  name: string,
): Promise<void> {
  const library = getLibrary(editor.scope);
  const current = currentLibraryDocument(editor.scope);
  if (!library || !current) return;
  try {
    const bytes = await editor.client.exportPaged();
    const kept = await commitSave(editor.scope, bytes, name, {
      message: `Snapshot: ${name}`,
    });
    if (kept?.moved) await keepCheckpoint(editor, name, "named");
  } catch (err) {
    console.warn("History: the library did not keep the snapshot:", err);
  }
}
