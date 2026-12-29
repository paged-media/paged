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

// The open documents' tabs at the head of the document row (editor ADR
// 1250; the brief's ch03 "Document tabs"). With one document open there is
// nothing to choose: the breadcrumb names it, and the row draws no tab.
//
// · A tab says the document's name and, as a dot and in words, what its
//   save state is when that is anything but "nothing to save". A long name
//   gives way in its middle, so two versions of one file stay apart; two
//   documents of one name carry a number (state/documents/names.ts).
// · One tab stop (the dock strips' tablist, ADR 259), but showing a
//   document is asked for: the arrows, Home and End move between the tabs,
//   Enter, Space or a click shows one. A switch leaves an edit context,
//   which can ask, so an arrow must not do it on its way past.
// · Delete closes the tab the focus is on, the cross and a middle click
//   the one they are on; each asks first when that document has unsaved
//   work. The cross is the pointer's: a button inside a tab is not
//   reachable for assistive technology, which has Delete and the list.
// · Ctrl/Cmd+Shift and an arrow move a tab, as dragging it does.
// · The document on screen keeps its name: the other tabs narrow first,
//   then go to the list, and in a narrow row the breadcrumb, which would
//   say the name twice, goes too (globals.css, `.pg-document-row`).
// · Tabs that do not fit are in the list at the end, which has every
//   document, whatever fits, and what can be done with them.
// · A polite live region says which document is on screen after every
//   switch, however it was made, and where a moved tab went.

import { useStrings } from "@paged-media/strings";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { saveStatusLabel } from "../../chrome/SaveStatus";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useEscapeHandler } from "../../interaction/escape-arbiter";
import { focusCanvasViewport } from "../../focus/canvas-surface";
import { Icon } from "../../icons";
import { closeDocumentTab } from "../../state/commands/file-commands";
import { PAGED_FILE_NEW_DIALOG } from "../../state/commands/new-document";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { documentNames, useDocumentNames } from "../../state/documents/names";
import {
  documentSessionsOf,
  useDocumentSessions,
  type DocumentSession,
} from "../../state/documents/sessions";
import { editorRootOf } from "../../state/editor-root";
import { useOwnEditorScope } from "../../state/editor-scope";
import { useOptionalPaged } from "../../state/paged-editor";
import { saveStateOf } from "../../state/save-status";
import { useWorkspaceAllocation } from "./allocation";
import { useDocumentCommands } from "./document-commands";
import { DL } from "./messages";

/** How far a pressed tab travels before it is dragged (CSS px). */
const DRAG_PX = 5;

/** The tabs a switcher of `count` draws: a run of them that has the one
 *  the user is at. */
export function shownTabs<T>(
  all: readonly T[],
  at: number,
  count: number,
): readonly T[] {
  if (count >= all.length) return all;
  const from = Math.max(0, at - count + 1);
  return all.slice(from, from + count);
}

/** A name in two parts: the first gives way when the tab is narrow, the
 *  last stays (the version and the extension, which tell files apart). */
export function splitName(name: string): readonly [string, string] {
  const characters = [...name];
  const tail = Math.min(12, Math.floor(characters.length / 2));
  return [
    characters.slice(0, characters.length - tail).join(""),
    characters.slice(characters.length - tail).join(""),
  ];
}

export function DocumentTabs() {
  const strings = useStrings();
  const editor = useOwnEditorScope();
  const paged = useOptionalPaged();
  const { open, active } = useDocumentSessions(editor);
  const sessions = documentSessionsOf(editor);
  const names = useDocumentNames(editor);
  const { documentTabs, documentTabsShown } = useWorkspaceAllocation();
  const said = useAnnouncement();
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  // The tab the arrows are at; null while the focus is elsewhere, and the
  // tab stop is the document on screen.
  const [roving, setRoving] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);

  const enabled = sessions.multiple();
  const named = open.map((s): [string, string] => [
    s.key,
    names.get(s.key) ?? "",
  ]);
  useDocumentCommands(editor, enabled, named);

  // A tab the keyboard asked for takes the focus once it is drawn.
  useEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    const tab = strip?.querySelector<HTMLElement>(
      `[data-dl-document-tab="${CSS.escape(key)}"]`,
    );
    if (!tab) return;
    focusNext.current = null;
    tab.focus();
  });

  const at = roving !== null && open.some((s) => s.key === roving);
  const stop = at ? roving : active.key;
  const place = open.findIndex((s) => s.key === stop);
  const condensed = documentTabs === "condensed";
  const drawn = condensed ? shownTabs(open, place, documentTabsShown) : open;

  const goTo = (key: string) => {
    focusNext.current = key;
    setRoving(key);
  };
  const close = async (key: string, byKeyboard: boolean) => {
    if (!paged) return;
    const closed = await closeDocumentTab(paged, key);
    if (!byKeyboard || !closed) return;
    const left = sessions.snapshot();
    // One document is left: the strip is gone, and the focus goes to it.
    if (left.open.length < 2)
      focusCanvasViewport({ root: editorRootOf(editor) });
    else goTo(left.active.key);
  };
  const move = (key: string, to: number) => {
    if (to < 0 || to >= open.length) return;
    sessions.move(key, to);
    said.moved(key);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey) return;
    // The keys are about the tab that has the focus, however it got it: a
    // screen reader's cursor sets it without an arrow key.
    const here = tabKeyOf(e.target) ?? stop!;
    const place = open.findIndex((s) => s.key === here);
    const last = open.length - 1;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && step !== 0) {
      e.preventDefault();
      e.stopPropagation();
      focusNext.current = here;
      move(here, place + step);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    let next: number;
    if (step !== 0) next = (place + step + open.length) % open.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else if (e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      void close(here, true);
      return;
    } else return;
    e.preventDefault();
    goTo(open[next]!.key);
  };

  if (!enabled) return null;
  return (
    <>
      <span className="sr-only" role="status" data-dl-document-announcement="">
        {said.text}
      </span>
      {open.length > 1 && (
        <div
          data-dl-document-tabs={documentTabs}
          style={{
            ...switcherStyle,
            // Condensed, it draws what the allocator found room for.
            flexShrink: condensed ? 0 : 1,
          }}
        >
          <div
            ref={setStrip}
            role="tablist"
            aria-label={strings.t(DL.documentTabs)}
            onKeyDown={onKeyDown}
            onFocus={(e) => {
              const key = tabKeyOf(e.target);
              if (key !== null) setRoving(key);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setRoving(null);
            }}
            style={stripStyle}
          >
            {drawn.map((session) => (
              <DocumentTab
                key={session.key}
                session={session}
                name={names.get(session.key) ?? ""}
                place={open.indexOf(session) + 1}
                count={open.length}
                shown={session.key === active.key}
                tabStop={session.key === stop}
                strip={strip}
                onShow={() => void sessions.activate(session.key)}
                onClose={() => void close(session.key, false)}
                onMove={(to) => sessions.move(session.key, to)}
                onMoved={() => said.moved(session.key)}
              />
            ))}
          </div>
          <DocumentList
            sessions={open}
            active={active.key}
            names={names}
            hidden={open.length - drawn.length}
            onShow={(key) => void sessions.activate(key)}
            onMove={(by) =>
              move(active.key, open.findIndex((s) => s.key === active.key) + by)
            }
            onClose={() => void close(active.key, true)}
            onCloseOthers={async () => {
              if (!paged) return;
              for (const s of open)
                if (s.key !== active.key)
                  if (!(await closeDocumentTab(paged, s.key))) return;
            }}
          />
          <NewDocument />
        </div>
      )}
    </>
  );
}

/** New document…, beside the tabs it will join. */
function NewDocument() {
  const commands = useRegistryView(useRegistries().commands);
  const command = commands.get(PAGED_FILE_NEW_DIALOG);
  if (!command || commands.offered?.(PAGED_FILE_NEW_DIALOG) === false)
    return null;
  return (
    <button
      type="button"
      data-dl-new-document=""
      aria-label={command.title}
      title={command.title}
      onClick={() => void commands.invoke(PAGED_FILE_NEW_DIALOG)}
      style={listButtonStyle}
    >
      <Icon name="ui-plus" size={16} />
    </button>
  );
}

/** The document of the tab `target` is, or is in. */
function tabKeyOf(target: EventTarget): string | null {
  const tab = (target as Element).closest<HTMLElement>(
    "[data-dl-document-tab]",
  );
  return tab?.dataset.dlDocumentTab ?? null;
}

/** What the live region says. */
function useAnnouncement(): { text: string; moved: (key: string) => void } {
  const strings = useStrings();
  const editor = useOwnEditorScope();
  const [text, setText] = useState("");
  const sentence = (
    message: typeof DL.documentShown | typeof DL.documentMoved,
    key: string,
  ) => {
    const { open } = documentSessionsOf(editor).snapshot();
    if (open.length < 2) return "";
    return strings.t(message, {
      name: documentNames(editor, strings).get(key) ?? "",
      place: open.findIndex((s) => s.key === key) + 1,
      count: open.length,
    });
  };
  const latest = useRef(sentence);
  useEffect(() => {
    latest.current = sentence;
  });
  useEffect(
    () =>
      documentSessionsOf(editor).switched.subscribe(({ to }) =>
        setText(latest.current(DL.documentShown, to.key)),
      ),
    [editor],
  );
  return {
    text,
    moved: (key) => setText(sentence(DL.documentMoved, key)),
  };
}

function useSaveWords(session: DocumentSession) {
  const strings = useStrings();
  const store = saveStateOf(session.scope);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return saveStatusLabel(state, strings);
}

function DocumentTab({
  session,
  name,
  place,
  count,
  shown,
  tabStop,
  strip,
  onShow,
  onClose,
  onMove,
  onMoved,
}: {
  session: DocumentSession;
  name: string;
  place: number;
  count: number;
  shown: boolean;
  tabStop: boolean;
  strip: HTMLElement | null;
  onShow: () => void;
  onClose: () => void;
  onMove: (to: number) => void;
  onMoved: () => void;
}) {
  const strings = useStrings();
  const { label, tone } = useSaveWords(session);
  const [head, tail] = splitName(name);
  const drag = useTabDrag(strip, place - 1, onMove, onMoved);
  const words = strings.t(DL.documentTab, { name, state: label });
  return (
    <div
      role="presentation"
      data-active={shown || undefined}
      data-dl-moving={drag.moving || undefined}
      style={tabStyle(shown, drag.moving)}
    >
      <button
        type="button"
        role="tab"
        aria-selected={shown}
        aria-setsize={count}
        aria-posinset={place}
        aria-label={words}
        aria-keyshortcuts="Delete"
        tabIndex={tabStop ? 0 : -1}
        title={words}
        data-dl-document-tab={session.key}
        data-dl-save-tone={tone}
        onPointerDown={drag.press}
        onClick={() => {
          if (!drag.consumeClick()) onShow();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) onClose();
        }}
        style={tabButtonStyle}
      >
        <Icon name="ui-page" size={15} style={{ flexShrink: 0 }} />
        <span style={nameStyle}>
          <span
            style={
              head.length > 2 ? { ...headStyle, minWidth: "1.6em" } : headStyle
            }
          >
            {head}
          </span>
          <span style={tailStyle}>{tail}</span>
        </span>
        {tone !== "quiet" && tone !== "saved" && (
          <span
            aria-hidden
            style={{ ...dotStyle, background: TONE_COLOR[tone] }}
          />
        )}
      </button>
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        title={strings.t(DL.closeDocument, { name })}
        data-dl-close-document={session.key}
        onClick={onClose}
        style={crossStyle}
      >
        <Icon name="ui-x" size={12} />
      </button>
    </div>
  );
}

/** Dragging a tab along the strip: it takes the place it is over while it
 *  is dragged; Escape puts it back. */
function useTabDrag(
  strip: HTMLElement | null,
  place: number,
  onMove: (to: number) => void,
  onMoved: () => void,
) {
  const [moving, setMoving] = useState(false);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const putBack = useRef<(() => void) | null>(null);
  const latest = useRef({ place, onMove, onMoved });
  useEffect(() => {
    latest.current = { place, onMove, onMoved };
  });
  useEffect(() => () => stop.current?.(), []);
  useEscapeHandler({
    id: "paged.documents.tabDrag",
    tier: "gesture",
    isActive: () => putBack.current !== null && dragged.current,
    resolve: () => putBack.current?.(),
  });

  const press = (e: ReactPointerEvent<HTMLButtonElement>) => {
    dragged.current = false;
    if (e.button !== 0 || !strip) return;
    const { clientX, pointerId } = e;
    const own = e.currentTarget.dataset.dlDocumentTab;
    const from = place;
    const follow = (m: PointerEvent) => {
      if (m.pointerId !== pointerId) return;
      if (!dragged.current && Math.abs(m.clientX - clientX) < DRAG_PX) return;
      if (!dragged.current) {
        dragged.current = true;
        setMoving(true);
      }
      const tabs = [
        ...strip.querySelectorAll<HTMLElement>("[data-dl-document-tab]"),
      ];
      const mine = tabs.findIndex((t) => t.dataset.dlDocumentTab === own);
      if (mine < 0) return;
      // The place among the others, by their middles.
      const before = tabs.filter((t, i) => {
        if (i === mine) return false;
        const r = t.getBoundingClientRect();
        return r.left + r.width / 2 < m.clientX;
      }).length;
      if (before !== mine)
        latest.current.onMove(latest.current.place + before - mine);
    };
    const end = () => {
      stop.current?.();
      if (dragged.current && latest.current.place !== from)
        latest.current.onMoved();
    };
    stop.current?.();
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    putBack.current = () => {
      stop.current?.();
      latest.current.onMove(from);
    };
    stop.current = () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      stop.current = null;
      putBack.current = null;
      setMoving(false);
    };
  };
  return {
    moving,
    press,
    /** The click that ends a drag shows nothing. */
    consumeClick: () => {
      const was = dragged.current;
      dragged.current = false;
      return was;
    },
  };
}

/** Every open document, and what can be done with the one on screen. */
function DocumentList({
  sessions,
  active,
  names,
  hidden,
  onShow,
  onMove,
  onClose,
  onCloseOthers,
}: {
  sessions: readonly DocumentSession[];
  active: string;
  names: ReadonlyMap<string, string>;
  /** How many have no tab for want of room. */
  hidden: number;
  onShow: (key: string) => void;
  onMove: (by: 1 | -1) => void;
  onClose: () => void;
  onCloseOthers: () => Promise<void>;
}) {
  const strings = useStrings();
  const at = sessions.findIndex((s) => s.key === active);
  const name = names.get(active) ?? "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-dl-document-list={hidden}
        aria-label={
          hidden > 0
            ? strings.t(DL.documentListHidden, { count: hidden })
            : strings.t(DL.documentList)
        }
        title={strings.t(DL.documentList)}
        style={listButtonStyle}
      >
        {hidden > 0 && <span className="pg-value">+{hidden}</span>}
        <Icon name="ui-chevron-down" size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4}>
        <DropdownMenuRadioGroup value={active} onValueChange={onShow}>
          {sessions.map((session) => (
            <DocumentListItem
              key={session.key}
              session={session}
              name={names.get(session.key) ?? ""}
            />
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-dl-document-move="left"
          disabled={at <= 0}
          onSelect={() => onMove(-1)}
        >
          {strings.t(DL.moveTabLeft)}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-dl-document-move="right"
          disabled={at >= sessions.length - 1}
          onSelect={() => onMove(1)}
        >
          {strings.t(DL.moveTabRight)}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem data-dl-document-close="" onSelect={onClose}>
          {strings.t(DL.closeDocument, { name })}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-dl-document-close-others=""
          onSelect={() => void onCloseOthers()}
        >
          {strings.t(DL.closeOtherDocuments)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DocumentListItem({
  session,
  name,
}: {
  session: DocumentSession;
  name: string;
}) {
  const { label, tone } = useSaveWords(session);
  return (
    <DropdownMenuRadioItem
      value={session.key}
      data-dl-document-item={session.key}
    >
      <span style={itemNameStyle}>{name}</span>
      {tone !== "quiet" && tone !== "saved" && (
        <span style={itemStateStyle}>{label}</span>
      )}
    </DropdownMenuRadioItem>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const TONE_COLOR = {
  pending: "var(--status-progress)",
  local: "var(--status-info)",
  warn: "var(--status-review)",
  error: "var(--status-error)",
} as const;

const switcherStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  alignSelf: "stretch",
  minWidth: 0,
  flexGrow: 0,
};

const stripStyle: CSSProperties = {
  display: "flex",
  alignSelf: "stretch",
  minWidth: 0,
  // With more tabs than fit and nothing condensed, the rest scroll.
  overflowX: "auto",
  overflowY: "hidden",
  scrollbarWidth: "none",
};

function tabStyle(shown: boolean, moving: boolean): CSSProperties {
  return {
    display: "flex",
    alignItems: "center",
    flex: shown ? "0 0 auto" : "0 1 auto",
    // The cross, and room for the end of a name (the allocator's
    // DOCUMENT_TAB_MIN_PX at Compact density).
    minWidth: "calc(84px + var(--target))",
    maxWidth: 260,
    // With more tabs than fit and nothing condensed, it stays in sight.
    ...(shown ? { position: "sticky", left: 0, right: 0, zIndex: 1 } : {}),
    boxShadow: moving ? "var(--shadow-floating)" : "none",
    borderRight: "1px solid var(--pg-group-perimeter)",
    background: moving || shown ? "var(--pg-panel)" : "transparent",
    color: shown ? "var(--pg-text-primary)" : "var(--pg-text-secondary)",
    fontWeight: shown ? 600 : 400,
  };
}

const tabButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  flex: "1 1 auto",
  minWidth: 0,
  height: "100%",
  padding: "0 4px 0 12px",
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
  touchAction: "none",
};

const nameStyle: CSSProperties = {
  display: "flex",
  minWidth: 0,
  whiteSpace: "pre",
};

const headStyle: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  minWidth: 0,
};

const tailStyle: CSSProperties = { flexShrink: 0 };

const dotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: "50%",
  flexShrink: 0,
};

const crossStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  width: 24,
  height: 24,
  marginRight: 2,
  padding: 0,
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
};

const listButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 4,
  flexShrink: 0,
  minWidth: "var(--target)",
  height: "var(--target)",
  padding: "0 6px",
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  font: "inherit",
  cursor: "pointer",
};

const itemNameStyle: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: 420,
};

const itemStateStyle: CSSProperties = {
  marginLeft: "auto",
  paddingLeft: 16,
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2)",
};
