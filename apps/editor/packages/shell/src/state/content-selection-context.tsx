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
  useLayoutEffect,
  useMemo,
  type PropsWithChildren,
} from "react";

import {
  TYPING_HOLD_MAX_MS,
  TYPING_SETTLE_MS,
  type CaretGeometry,
  type ContentSelection,
  type PropertyPath,
  type SelectionRect,
  type Value,
} from "@paged-media/client";

import { useCanvasClient } from "./canvas-client-context";
import { documentRecordOf } from "./document-context";
import {
  documentState,
  useDocumentScope,
  useDocumentState,
} from "./document-state";
import {
  documentScoped,
  isActiveDocumentScope,
  scoped,
  type EditorScope,
} from "./editor-scope";
import { sameStream } from "./selection-ends";

interface ContentSelectionContextValue {
  /** Canonical content selection (story + offsets + affinity). */
  contentSelection: ContentSelection | null;
  /** Setter that round-trips through the worker — every change posts
   * `SetSelection` and refreshes caret + selection geometry. `typing`: the
   * caret a typed key advanced (editor ADR 1232 amendment, F-56) — the
   * selection's listeners (`subscribeSelection`: the plugins' readers of
   * the caret's formatting) hear of it once the keys pause, as the panels
   * hear of the document change. */
  setContentSelection: (
    sel: ContentSelection | null,
    opts?: { typing?: boolean },
  ) => void;

  /** Caret position for the current selection's start offset. */
  caret: CaretGeometry | null;
  setCaret: (caret: CaretGeometry | null) => void;

  /** One rect per visible line covered by the selection range. */
  selectionRects: SelectionRect[];
  setSelectionRects: (rects: SelectionRect[]) => void;

  /** Ref mirroring `contentSelection` so async callbacks (the
   * post-mutation refresh) can read the latest value without
   * closing over a stale state snapshot. */
  contentSelectionRef: React.MutableRefObject<ContentSelection | null>;

  /** The character style, or the character formatting, chosen at a
   *  collapsed caret, kept for the text typed there (finding PN-152, InDesign's insertion-point style; editor
   *  ADR 236). The engine stores no style on an empty range, so the caret
   *  holds it: the next insert at the caret carries it, and any new
   *  selection drops it. `null` when none was chosen. */
  typingStyle: TypingStyle | null;
  setTypingStyle: (style: TypingStyle | null) => void;

  /** Extensions ADR 348 — called after every `setContentSelection` (the
   *  plugin host's `host.text.onDidChangeSelection`). Returns the
   *  unsubscribe. */
  subscribeSelection: (listener: () => void) => () => void;

  /** Editor ADR 301 — show the caret and range of `storyId` on `pageId`.
   *  A master's story is laid out on every page that shows the master,
   *  and the engine answers its geometry on the first of them; a header
   *  edited in place is edited on the page it was entered on. `null`
   *  drops the pin. */
  pagePin: PagePin | null;
  setPagePin: (pin: PagePin | null) => void;
}

/** Where a story's caret is shown (editor ADR 301). */
export interface PagePin {
  storyId: string;
  pageId: string;
}

/** The caret and range geometry moved onto the pinned page when the
 *  selection is in the pinned story (editor ADR 301). The geometry is
 *  page-local, and a master's frame stands at the same place on every
 *  page that shows the master, so only the page changes. */
export function pinToPage<T extends { pageId: CaretGeometry["pageId"] }>(
  geometry: T,
  selection: ContentSelection | null,
  pin: PagePin | null,
): T {
  if (!pin || !selection || selection.storyId !== pin.storyId) return geometry;
  if (String(geometry.pageId) === pin.pageId) return geometry;
  return { ...geometry, pageId: pin.pageId as T["pageId"] };
}

/** A character style held for a caret (see `typingStyle`). */
export interface TypingStyle {
  /** The caret it was chosen at: in the story's body, or in a table
   *  cell's own text (`cell`, 09.21). */
  storyId: string;
  offset: number;
  cell?: ContentSelection["cell"];
  /** The character style's `Self` id. */
  characterStyle?: string;
  /** Character properties chosen at the caret (Cmd+B, then type; editor ADR
   *  1262), as property writes. */
  formats?: readonly HeldFormat[];
}

/** One character property held for the text typed next. */
export interface HeldFormat {
  path: PropertyPath;
  value: Value;
}

/** What `held` holds for the caret `sel`, or null: the same story, offset
 *  and cell (none for the body), and a caret, not a range. */
export function heldAtCaret(
  held: TypingStyle | null,
  sel: Pick<ContentSelection, "storyId" | "start" | "end" | "cell"> | null,
): TypingStyle | null {
  if (!held || !sel || sel.start !== sel.end) return null;
  return held.offset === sel.start && sameStream(held, sel) ? held : null;
}

/** The character style held for the caret `sel`, or null. */
export function heldStyleAt(
  held: TypingStyle | null,
  sel: Pick<ContentSelection, "storyId" | "start" | "end" | "cell"> | null,
): string | null {
  return heldAtCaret(held, sel)?.characterStyle ?? null;
}

const Context = createContext<ContentSelectionContextValue | null>(null);

// The held style, mirrored for the text input path, which inserts from a
// key handler outside React's render (`heldTypingStyle`). One caret per
// open document, so it is kept by the document's client (plan task E1;
// editor ADR 1250): written only by the provider's setter for it.
const heldBy = new WeakMap<object, TypingStyle | null>();

/** The formatting held for the caret `sel` in `client`'s editor (finding
 *  PN-152), or `null`: what an insert at that caret applies to the text it
 *  adds. */
export function heldTypingStyle(
  client: object,
  sel: Pick<ContentSelection, "storyId" | "start" | "end" | "cell">,
): TypingStyle | null {
  return heldAtCaret(heldBy.get(client) ?? null, sel);
}

const SELECTION = documentState<ContentSelection | null>(
  "contentSelection",
  () => null,
);
const CARET = documentState<CaretGeometry | null>("caret", () => null);
const RECTS = documentState<SelectionRect[]>("selectionRects", () => []);
const TYPING_STYLE = documentState<TypingStyle | null>(
  "typingStyle",
  () => null,
);
const PAGE_PIN = documentState<PagePin | null>("pagePin", () => null);

/** What an open document's caret keeps outside React's state (editor ADR
 *  1250, rows 14 and 19). */
const CARET_STATE = documentScoped("caretState", () => ({
  selection: { current: null as ContentSelection | null },
  // The document the selection was made in: one that takes its place has
  // other stories, and no caret until one is put there.
  document: null as string | null,
  // The newest selection's number. A caret or rects answer is applied only
  // while its selection is still the newest, so an answer that arrives
  // after the selection moved or was cleared (Escape) is dropped (SH-106,
  // ADR 248).
  newest: 0,
  // A typed caret's notice to the selection's listeners, held while keys
  // keep coming (F-56): when it was first held, and the timer that sends it.
  held: null as {
    since: number;
    timer: ReturnType<typeof setTimeout>;
  } | null,
}));

const openDocId = (scope: EditorScope): string | null =>
  documentRecordOf(scope).handle()?.docId ?? null;

/** The selection's listeners, per editor: a plugin's reader of the caret
 *  hears the document on screen, whichever it is. */
const LISTENERS = scoped("contentSelectionListeners", () => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
});

export function ContentSelectionProvider({ children }: PropsWithChildren) {
  const client = useCanvasClient();
  const scope = useDocumentScope();
  const [contentSelection, setContentSelectionRaw] = useDocumentState(
    scope,
    SELECTION,
  );
  const [caret, setCaret] = useDocumentState(scope, CARET);
  const [selectionRects, setSelectionRects] = useDocumentState(scope, RECTS);
  const [typingStyle, setTypingStyleRaw] = useDocumentState(
    scope,
    TYPING_STYLE,
  );
  const [pagePin, setPagePin] = useDocumentState(scope, PAGE_PIN);
  const state = scope.get(CARET_STATE);
  const contentSelectionRef = state.selection;
  const { listeners, subscribe: subscribeSelection } = scope.get(LISTENERS);
  // eslint-disable-next-line no-restricted-syntax -- a member of the context value, an effect dependency of its consumers (ADR 229)
  const setTypingStyle = useCallback(
    (style: TypingStyle | null) => {
      heldBy.set(client, style);
      setTypingStyleRaw(style);
    },
    [client, setTypingStyleRaw],
  );
  // eslint-disable-next-line no-restricted-syntax -- a member of the context value, an effect dependency of its consumers (ADR 229)
  const setContentSelection = useCallback(
    (sel: ContentSelection | null, opts?: { typing?: boolean }) => {
      const at = scope.get(CARET_STATE);
      setContentSelectionRaw(sel);
      // The ref leads the render, so a listener reads the new selection,
      // and so does a panel that reads the caret reader handed to plugins
      // (`getEditor().contentSelection.contentSelectionRef`) while it
      // renders. This setter is the only writer of the selection, so the
      // ref always holds the newest one.
      at.selection.current = sel;
      at.document = sel && openDocId(scope);
      const notify = () => {
        if (at.held) clearTimeout(at.held.timer);
        at.held = null;
        // A caret that moves in a document behind another is nobody's
        // selection now.
        if (!isActiveDocumentScope(scope)) return;
        for (const fn of [...listeners]) {
          try {
            fn();
          } catch {
            /* a listener's failure is its own */
          }
        }
      };
      if (opts?.typing) {
        const now = Date.now();
        const since = at.held?.since ?? now;
        if (at.held) clearTimeout(at.held.timer);
        const wait = Math.max(
          0,
          Math.min(TYPING_SETTLE_MS, since + TYPING_HOLD_MAX_MS - now),
        );
        at.held = { since, timer: setTimeout(notify, wait) };
      } else {
        notify();
      }
      // A new selection is a new insertion point: the style held for the
      // old caret goes (an insert applies it before it moves the caret).
      setTypingStyle(null);
      void client.setSelection(sel);
      const asked = ++at.newest;
      const current = () => asked === at.newest;
      if (sel) {
        void client
          .caretGeometry(sel)
          .then((c) => current() && setCaret(c))
          .catch(() => current() && setCaret(null));
        if (sel.start !== sel.end) {
          void client
            .selectionGeometry(sel)
            .then((r) => current() && setSelectionRects(r))
            .catch(() => current() && setSelectionRects([]));
        } else {
          setSelectionRects([]);
        }
      } else {
        setCaret(null);
        setSelectionRects([]);
      }
    },
    [
      client,
      scope,
      listeners,
      setContentSelectionRaw,
      setCaret,
      setSelectionRects,
      setTypingStyle,
    ],
  );

  // As it happens, not in the next render: a key's command reads the caret
  // from the ref.
  useLayoutEffect(() => {
    const leave = () => {
      const at = scope.get(CARET_STATE);
      if (at.selection.current && at.document !== openDocId(scope))
        setContentSelection(null);
    };
    leave();
    return documentRecordOf(scope).subscribe(leave);
  }, [scope, setContentSelection]);

  // eslint-disable-next-line no-restricted-syntax -- the context value its consumers compare (ADR 229)
  const value = useMemo<ContentSelectionContextValue>(
    () => ({
      contentSelection,
      setContentSelection,
      caret: caret && pinToPage(caret, contentSelection, pagePin),
      setCaret,
      selectionRects: pagePin
        ? selectionRects.map((r) => pinToPage(r, contentSelection, pagePin))
        : selectionRects,
      setSelectionRects,
      contentSelectionRef,
      typingStyle,
      setTypingStyle,
      subscribeSelection,
      pagePin,
      setPagePin,
    }),
    [
      contentSelection,
      setContentSelection,
      caret,
      setCaret,
      selectionRects,
      setSelectionRects,
      contentSelectionRef,
      typingStyle,
      setTypingStyle,
      subscribeSelection,
      pagePin,
      setPagePin,
    ],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The content selection context, or `null` outside its provider. */
export function useOptionalContentSelection(): ContentSelectionContextValue | null {
  return useContext(Context);
}

export function useContentSelection(): ContentSelectionContextValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error(
      "useContentSelection called outside ContentSelectionProvider",
    );
  }
  return ctx;
}
