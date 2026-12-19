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

// IN-FRAME TEXT EDITING — the modal session behind the `webFrame` edit
// context (the K-1 shape paged.sheet's grid uses).
//
// Inside the context (double-click the frame), a click on rendered text
// opens an edit of the DOM text node under it:
//
//   click ──▶ engine.renderInspected (layer + text map)        engine-loader.ts
//         ──▶ hitText → (node ordinal, offset)                 web-model inspect.ts
//         ──▶ scanTextNodes(source.html)[ordinal], its text checked against
//             the engine's (a mismatch refuses: the text is template output,
//             or the markup moves it)                          web-model source-text.ts
//   keys  ──▶ the node's text + caret (typing, Backspace/Delete, arrows,
//             Home/End); every change re-renders the frame after a short
//             debounce with editTextNode(source) and moves the caret overlay
//   Enter ──▶ commit: writeWebSource — one undoable document step; the
//             panel's draft history records it too (draft-store.ts)
//   Esc   ──▶ cancel: the frame shows the source as it was
//
// While an edit is open the context is DIRTY, so the host routes every key
// here (Enter and Esc included) and Cmd+Z steps the edit's own keystrokes;
// with no edit open, Cmd+Z steps the panel's draft history (ADR 012).
//
// Only an unthreaded frame under a clip, grow or thread policy is edited in
// place: a threaded frame's text is cut across frames and a shrunk frame is
// scaled, so a point on the canvas does not name one place in the layout
// the inspected render reads.
//
// The host leaves the context in one go: commit (or cancel), then exit, then
// perhaps another document on screen. An edit therefore ends on its own
// frame and text, taken when it ends, and writes to the document it was made
// in; a save and a document switch wait for that write (`settled`).

import { defineMessages, t } from "@paged-media/strings";
import type {
  BundleHost,
  ElementId,
  ElementGeometryItem,
} from "@paged-media/plugin-api";
import { PX_PER_PT } from "@paged-media/helpers";
import {
  asFrameTarget,
  caretAt,
  editTextNode,
  hitText,
  outlineIndexAt,
  scanTextNodes,
  tagOutline,
  sourceKeyFor,
  type InspectedRender,
  type SourceTextNode,
  type WebFrameSource,
} from "../../web-model/src";

import { persistentSceneSurface } from "./bake";
import { resolveBindings } from "./bindings";
import { engineDocument } from "./engine-document";
import { reclaimResources } from "./engine-inputs";
import { loadWebEngine, type WebEngine } from "./engine-loader";
import { hostHere, onScreen } from "./open-document";
import { draftKeyFor, type DraftSession } from "./panels/draft-store";
import { contentToPage, reportCanvasPick } from "./outline-highlight";
import { overlayChannel } from "./overlay-channel";
import { loadWebSource, writeWebSource } from "./source-part";

const M = defineMessages("web.inFrame", {
  notSaved: "the edit was not saved: {reason}",
  documentRefused: "the document refused it",
});

/** Debounce between a keystroke and the frame's re-render, ms. */
export const IN_FRAME_RENDER_MS = 80;

/** Diagnostics key suffix of the session's notes. */
const DIAG_SUFFIX = "#in-frame";

interface Step {
  text: string;
  caret: number;
}

interface OpenEdit {
  node: SourceTextNode;
  ordinal: number;
  text: string;
  caret: number;
  history: Step[];
  at: number;
  /** Its commit or its cancel, once one began: it ends once. */
  ending?: Promise<boolean>;
}

interface Frame {
  /** The host kept on the frame's document. */
  here: BundleHost;
  id: ElementId;
  /** The key of its draft history. */
  key: string;
  source: WebFrameSource;
  geometry: ElementGeometryItem | null;
  /** The render of the persisted source (what cancel restores). */
  base: InspectedRender;
  /** The latest render (the edited text, once a re-render landed). */
  current: InspectedRender;
  widthPx: number;
  heightPx: number;
  bound: Record<string, string>;
}

export interface InFrameEditSession {
  /** The context was entered on `id`. */
  enter(id: ElementId): void;
  /** The context exits. An edit whose commit or cancel began ends as it
   *  would have; any other open edit is dropped. */
  exit(): void;
  /** A press at a frame-content point: places the caret, opening an edit of
   *  the text node there (committing an edit of another node first). */
  pointerDown(x: number, y: number): Promise<void>;
  /** A key while the context is active; `true` when it was handled. */
  key(
    e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">,
  ): boolean;
  isEditing(): boolean;
  /** Write the open edit to the document (one undo step). */
  commit(): Promise<boolean>;
  /** Drop the open edit; the frame shows the persisted source again. */
  cancel(): Promise<void>;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /** What the session holds — for tests and the panel. */
  state(): {
    frame: string | null;
    node: number | null;
    text: string | null;
    caret: number | null;
    html: string | null;
  };
  /** Resolves when no re-render is pending. */
  idle(): Promise<void>;
  /** Resolves when every edit that is ending has ended (its text is in the
   *  document). */
  settled(): Promise<void>;
}

export interface InFrameEditOptions {
  engine?: () => Promise<WebEngine | null>;
  debounceMs?: number;
}

const sessions = new WeakMap<BundleHost, InFrameEditSession>();

/** The in-frame edit session `activate` created for `host`, if any. */
export function inFrameSessionFor(
  host: BundleHost,
): InFrameEditSession | undefined {
  return sessions.get(host);
}

export function createInFrameEditSession(
  host: BundleHost,
  drafts?: DraftSession,
  opts: InFrameEditOptions = {},
): InFrameEditSession {
  const engineOf = opts.engine ?? (() => loadWebEngine(host));
  const debounceMs = opts.debounceMs ?? IN_FRAME_RENDER_MS;
  let entered: ElementId | null = null;
  // The host kept on the document the context was entered in.
  let here: BundleHost = host;
  // Counts entries and exits: what a press began for an earlier one is
  // dropped.
  let visit = 0;
  let frame: Frame | null = null;
  let edit: OpenEdit | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rendering: Promise<void> | null = null;
  const endings = new Set<Promise<boolean>>();

  // The problems are those of the document on screen.
  const note = (id: ElementId, from: BundleHost, message: string | null) => {
    const t = asFrameTarget(id);
    if (!t) return;
    if (!onScreen(from)) {
      if (message) host.log.warn(`in-frame edit: ${message}`);
      return;
    }
    host.diagnostics.set(
      sourceKeyFor(t) + DIAG_SUFFIX,
      message ? [{ severity: "info", message, source: "in-frame edit" }] : [],
    );
  };

  // The caret's own overlay channel: without an overlay grant the edit
  // works without a drawn caret.
  const overlay = overlayChannel(host, "caret");

  const drawCaret = () => {
    if (!frame || !edit || !frame.geometry?.pageId) {
      overlay(null);
      return;
    }
    const at = caretAt(frame.current.text, {
      node: edit.ordinal,
      offset: edit.caret,
    });
    if (!at) {
      overlay(null);
      return;
    }
    const pageId = frame.geometry.pageId;
    overlay([
      {
        pageId,
        points: [
          contentToPage(frame.geometry, at.x, at.top),
          contentToPage(frame.geometry, at.x, at.bottom),
        ],
      },
    ]);
  };

  const editedSource = (f: Frame, e: OpenEdit): WebFrameSource => ({
    ...f.source,
    html: editTextNode(f.source.html, e.node, e.text),
  });

  const renderSource = async (
    f: Frame,
    source: WebFrameSource,
  ): Promise<InspectedRender | null> => {
    const engine = await engineOf();
    if (!engine?.renderInspected) return null;
    const doc = engineDocument(source, f.bound);
    await reclaimResources(f.here, engine, doc.html);
    return engine.renderInspected(doc.html, f.widthPx, f.heightPx);
  };

  const submit = async (f: Frame, layer: InspectedRender["layer"]) => {
    const t = asFrameTarget(f.id);
    const surface = persistentSceneSurface(host);
    if (t && surface && onScreen(f.here))
      await surface.submit(t.id, layer as never);
  };

  const renderNow = () => {
    const f = frame;
    const e = edit;
    if (!f || !e) return;
    const run = (async () => {
      const out = await renderSource(f, editedSource(f, e));
      if (!out) return;
      f.current = out;
      if (frame !== f) return;
      await submit(f, out.layer);
      drawCaret();
    })().catch((err: unknown) =>
      host.log.warn(`in-frame edit: ${String(err)}`),
    );
    const done: Promise<void> = (rendering ?? Promise.resolve())
      .then(() => run)
      .then(() => {
        if (rendering === done) rendering = null;
      });
    rendering = done;
  };

  const rerender = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      renderNow();
    }, debounceMs);
  };

  /** Run a pending re-render now and wait for every render in flight. */
  const flush = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      renderNow();
    }
    await session.idle();
  };

  /** Load the entered frame: source, geometry, the base inspected render.
   *  Null when it is not edited in place, or the context was left
   *  meanwhile. */
  const load = async (id: ElementId): Promise<Frame | null> => {
    const t = asFrameTarget(id);
    if (!t) return null;
    const mine = visit;
    const from = here;
    const source = await loadWebSource(from, id);
    if (!source || visit !== mine) return null;
    if ((source.flow?.recipients.length ?? 0) > 0) {
      note(
        id,
        from,
        "a threaded frame is edited in the Web frame panel: its text is cut across frames",
      );
      return null;
    }
    if (source.options.overflow === "shrink") {
      note(
        id,
        from,
        "a frame that shrinks its content to fit is edited in the Web frame panel",
      );
      return null;
    }
    const [geometry] = await from.document.elementGeometry([id]);
    const b = geometry?.bounds;
    const widthPx = b ? Math.round(Math.max(0, b[3] - b[1]) * PX_PER_PT) : 0;
    const heightPx = b ? Math.round(Math.max(0, b[2] - b[0]) * PX_PER_PT) : 0;
    const bound = (await resolveBindings(from, id, source)).vars;
    if (visit !== mine) return null;
    const f: Frame = {
      here: from,
      id,
      key: draftKeyFor(from, t),
      source,
      geometry: geometry ?? null,
      base: { layer: { items: [] }, text: { nodes: [], lines: [] }, boxes: [] },
      current: {
        layer: { items: [] },
        text: { nodes: [], lines: [] },
        boxes: [],
      },
      widthPx,
      heightPx,
      bound,
    };
    frame = f;
    const base = await renderSource(f, source);
    if (frame !== f) return null;
    if (!base) {
      frame = null;
      note(
        id,
        from,
        "in-frame editing needs the web engine, which is not loaded",
      );
      return null;
    }
    f.base = base;
    f.current = base;
    return f;
  };

  /** Begin the end of `e`, or answer the one that began. */
  const end = (e: OpenEdit, how: () => Promise<boolean>): Promise<boolean> => {
    if (!e.ending) {
      const ending = how().finally(() => endings.delete(ending));
      e.ending = ending;
      endings.add(ending);
    }
    return e.ending;
  };

  /** `e` is over: no caret, no keys. */
  const close = (e: OpenEdit) => {
    if (edit !== e) return;
    edit = null;
    overlay(null);
  };

  /** Write `e` to the frame's document. */
  const write = async (f: Frame, e: OpenEdit): Promise<boolean> => {
    await flush();
    const prev = f.source;
    const next = editedSource(f, e);
    close(e);
    if (next.html === prev.html) return false;
    const out = await writeWebSource(f.here, f.id, next);
    if (!out.applied) {
      note(
        f.id,
        f.here,
        t(M.notSaved, { reason: out.reason ?? t(M.documentRefused) }),
      );
      await submit(f, f.base.layer);
      return false;
    }
    // The panel's draft history follows the document (draft-store.ts).
    drafts?.record(f.key, prev);
    drafts?.record(f.key, next);
    f.source = next;
    f.base = f.current;
    return true;
  };

  /** Drop `e`: the frame shows the source as it was. */
  const drop = async (f: Frame, e: OpenEdit): Promise<boolean> => {
    if (timer) clearTimeout(timer);
    timer = null;
    await session.idle();
    close(e);
    f.current = f.base;
    await submit(f, f.base.layer);
    return false;
  };

  const record = () => {
    if (!edit) return;
    edit.history.length = edit.at + 1;
    edit.history.push({ text: edit.text, caret: edit.caret });
    edit.at = edit.history.length - 1;
  };

  const stepTo = (at: number) => {
    if (!edit) return;
    edit.at = at;
    edit.text = edit.history[at].text;
    edit.caret = edit.history[at].caret;
    rerender();
    drawCaret();
  };

  const session: InFrameEditSession = {
    enter(id) {
      visit += 1;
      here = hostHere(host);
      entered = id;
      frame = null;
      edit = null;
      note(id, here, null);
    },
    exit() {
      visit += 1;
      if (timer) clearTimeout(timer);
      timer = null;
      overlay(null);
      if (entered) note(entered, here, null);
      entered = null;
      frame = null;
      edit = null;
    },
    async pointerDown(x, y) {
      const id = entered;
      if (!id) return;
      const mine = visit;
      await session.idle();
      // An edit that is ending changes the source the press lands on.
      await session.settled();
      if (visit !== mine) return;
      if (!frame && !(await load(id))) return;
      const f = frame as Frame | null;
      if (!f || visit !== mine) return;
      // The panel's outline marks the element under the press.
      const fid = (f.id as { id?: unknown }).id;
      if (typeof fid === "string") {
        reportCanvasPick(
          host,
          fid,
          outlineIndexAt(f.current.boxes, tagOutline(f.source.html), x, y),
        );
      }
      const hit = hitText(f.current.text, x, y);
      if (!hit) return;
      if (edit && hit.node === edit.ordinal) {
        edit.caret = Math.max(0, Math.min(edit.text.length, hit.offset));
        drawCaret();
        return;
      }
      if (edit) {
        await session.commit();
        if (frame !== f) return;
      }
      // The hit came from the render on screen; after a commit that is the
      // render of the committed source, which `f.source` now is.
      const nodes = scanTextNodes(f.source.html);
      const node = nodes[hit.node];
      const painted = f.current.text.nodes.find((n) => n.n === hit.node);
      if (!node || !painted || painted.text !== node.text) {
        note(
          id,
          f.here,
          "this text is not editable on the canvas (it comes from a template value, or the markup " +
            "places it elsewhere) — edit it in the Web frame panel",
        );
        return;
      }
      note(id, f.here, null);
      const caret = Math.max(0, Math.min(node.text.length, hit.offset));
      edit = {
        node,
        ordinal: hit.node,
        text: node.text,
        caret,
        history: [{ text: node.text, caret }],
        at: 0,
      };
      drawCaret();
    },
    key(e) {
      if (!edit) return false;
      const k = e.key;
      if (k === "Enter") {
        void session.commit();
        return true;
      }
      if (k === "Escape") {
        void session.cancel();
        return true;
      }
      if (e.metaKey || e.ctrlKey) return false;
      const t = edit.text;
      const c = edit.caret;
      const before = (i: number) =>
        i >= 2 &&
        /[\udc00-\udfff]/.test(t[i - 1]) &&
        /[\ud800-\udbff]/.test(t[i - 2])
          ? 2
          : 1;
      const after = (i: number) =>
        /[\ud800-\udbff]/.test(t[i] ?? "") &&
        /[\udc00-\udfff]/.test(t[i + 1] ?? "")
          ? 2
          : 1;
      switch (k) {
        case "ArrowLeft":
          edit.caret = Math.max(0, c - before(c));
          drawCaret();
          return true;
        case "ArrowRight":
          edit.caret = Math.min(t.length, c + after(c));
          drawCaret();
          return true;
        case "Home":
          edit.caret = 0;
          drawCaret();
          return true;
        case "End":
          edit.caret = t.length;
          drawCaret();
          return true;
        case "Backspace":
          if (c === 0) return true;
          edit.text = t.slice(0, c - before(c)) + t.slice(c);
          edit.caret = c - before(c);
          break;
        case "Delete":
          if (c >= t.length) return true;
          edit.text = t.slice(0, c) + t.slice(c + after(c));
          break;
        default:
          if ([...k].length !== 1) return false; // a named key we do not edit with
          edit.text = t.slice(0, c) + k + t.slice(c);
          edit.caret = c + k.length;
      }
      record();
      rerender();
      drawCaret();
      return true;
    },
    isEditing: () => edit !== null,
    async commit() {
      const f = frame;
      const e = edit;
      if (!f || !e) return false;
      return end(e, () => write(f, e));
    },
    async cancel() {
      const f = frame;
      const e = edit;
      if (!f || !e) return;
      await end(e, () => drop(f, e));
    },
    undo() {
      if (!edit || edit.at === 0) return false;
      stepTo(edit.at - 1);
      return true;
    },
    redo() {
      if (!edit || edit.at >= edit.history.length - 1) return false;
      stepTo(edit.at + 1);
      return true;
    },
    canUndo: () => !!edit && edit.at > 0,
    canRedo: () => !!edit && edit.at < edit.history.length - 1,
    state: () => ({
      frame: frame ? ((frame.id as { id?: string }).id ?? null) : null,
      node: edit?.ordinal ?? null,
      text: edit?.text ?? null,
      caret: edit?.caret ?? null,
      html:
        (frame && edit ? editedSource(frame, edit) : frame?.source)?.html ??
        null,
    }),
    async idle() {
      for (;;) {
        if (timer) {
          await new Promise((r) => setTimeout(r, debounceMs + 5));
          continue;
        }
        if (rendering) {
          await rendering;
          continue;
        }
        return;
      }
    },
    async settled() {
      await Promise.allSettled([...endings]);
    },
  };
  sessions.set(host, session);
  return session;
}
