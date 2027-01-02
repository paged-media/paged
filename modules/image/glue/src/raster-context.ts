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

// The rasterImage edit context (moved out of activate.ts, extensions ADR
// 1116; image ADR 462 amendment of 2026-12-18): a placed picture's pixels,
// edited as a DRAFT. Entering takes the frame's picture in and arms no
// tool (inspect first: a click or a pan changes nothing, and the image's
// history stays empty until the user edits). What the user does is the
// image's own until it is applied: leaving applies it through
// `commitToDocument`, as one document step, and a failed apply keeps the
// context, the pixels and the frame's original picture as they were. The
// question a host asks before discarding lists the adjustments made since
// the last apply (`pendingWork`), offers a copy as a file (`onSaveCopy`),
// and Discard takes the frame's picture in again, unchanged.

import type {
  BundleHost,
  Disposable,
  EditContextCommitResult,
  EditContextContribution,
  EditContextPendingWork,
  ElementId,
} from "@paged-media/plugin-api";
import { withDraftCopy } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import { contextHistory } from "./context-history";
import { draftCopyFor } from "./draft-copy";
import { isIdentity } from "./engine";
import { ownPicture } from "./own-picture";
import type { ImageSession } from "./session";

const M = defineMessages("image.draft", {
  applyFailed: "The image could not be applied to the document.",
  copyNoSaver: "This host has no file saver, so no copy can be saved here.",
  copyFailed: "The copy could not be made.",
  copyDeclined: "The copy was not saved.",
});

export interface RasterContextOptions {
  host: BundleHost;
  session: ImageSession;
  /** The breadcrumb's name. */
  label: string;
  /** The context's tool set; none is armed on entry. */
  toolIds: string[];
  /** The context's own panel. */
  panelIds: string[];
  /** The image's own Transform, Version and Export (extensions ADR 1110). */
  verbs: EditContextContribution["verbs"];
  /** What entering and leaving do beyond the session (the task bar, the
   *  workspace). */
  entered(id: ElementId): void;
  left(): void;
}

/** Do the panel's sliders hold an adjustment that is in no layer? */
export const adjustmentsPending = (session: ImageSession): boolean => {
  const { params, editingAdjustment } = session.state();
  return editingAdjustment === null && !isIdentity(params);
};

/** The rasterImage context, and what keeps its pending work current. */
export function rasterImageContext(options: RasterContextOptions): {
  contribution: EditContextContribution;
  subscription: Disposable;
  /** Settles once the picture the context was entered on is taken in. */
  taken(): Promise<unknown>;
} {
  const { host, session } = options;
  const drafts = host.supports("editContext.draft@1");
  // The journal steps the document already has: the steps of the last
  // state that was clean (taken in, or applied). What is in the journal
  // beyond them is the draft's pending work.
  let applied = new Set<number>();
  // Discard took the picture in again; the next entry must not reuse a
  // session that still shows the discarded pixels.
  let stale = false;
  const settle = () => {
    const s = session.state();
    if (!s.uncommitted) applied = new Set(s.history?.undoIds ?? []);
    // Closed with its document: the next picture is taken in anyway.
    if (!s.source) stale = false;
  };
  settle();
  const subscription = session.onDidChange(settle);
  /** The picture being taken in on entry. */
  let entering: Promise<unknown> = Promise.resolve();

  const pendingWork = (): readonly EditContextPendingWork[] => {
    const s = session.state();
    const h = s.history;
    if (!s.uncommitted || !h) return [];
    return h.undoSteps
      .filter((_, i) => !applied.has(h.undoIds[i] ?? -1))
      .map(pendingItem);
  };

  const apply = async (): Promise<EditContextCommitResult> => {
    if (!session.state().uncommitted) return { ok: true };
    let ok = false;
    try {
      ok = await session.commitToDocument();
    } catch (err) {
      return { ok: false, reason: String(err) };
    }
    if (ok) return { ok: true };
    return { ok: false, reason: session.state().status || t(M.applyFailed) };
  };

  const saveCopy = async (): Promise<EditContextCommitResult> => {
    if (!host.supports("shell.saveFile@1"))
      return { ok: false, reason: t(M.copyNoSaver) };
    const out = await session.rasterExportBytes("png").catch(() => null);
    if (!out)
      return { ok: false, reason: session.state().status || t(M.copyFailed) };
    const saved = await host.shell.saveFile({
      suggestedName: out.fileName,
      bytes: out.bytes,
      mimeType: "image/png",
    });
    return saved ? { ok: true } : { ok: false, reason: t(M.copyDeclined) };
  };

  const contribution: EditContextContribution = {
    type: "rasterImage",
    entry: "doubleClick",
    label: options.label,
    verbs: options.verbs,
    // The Edit menu reads "Undo <step>".
    undoLabel: () => session.state().history?.undoLabel ?? null,
    redoLabel: () => session.state().history?.redoLabel ?? null,
    // Editor ADR 285 — the host's History panel lists the image's own
    // journal while the context is active, and a click walks it.
    historySteps: () => contextHistory(session),
    onDidChangeHistory: (listener: () => void) => {
      const sub = session.onDidChange(listener);
      return () => sub.dispose();
    },
    // A draft: the host applies it on the way out and asks before it is
    // discarded (extensions ADR 1116). A host without drafts reads the
    // policy it knows and leaving commits, as before (onExit below).
    exitPolicy: drafts ? "draft" : "commit-if-safe",
    // Where the picture is the document, its preview is unsaved work too.
    isDirty: () =>
      session.state().uncommitted ||
      (ownPicture(host) && adjustmentsPending(session)),
    pendingWork,
    // The context that edits a placed image's pixels: the host offers it
    // as a picture frame's explicit "Edit image" level (D-05).
    editsPlacedImages: true,
    // Claimed by OUR OWN METADATA, never by kind: matching on kind would
    // claim every rectangle in the document. The marker is written with
    // the pixels when they are applied (`commitRevision`), never on entry:
    // a frame never applied is entered through "Edit image" instead.
    matches: (c) => c.metadata !== null,
    // The surface follows the context: inside a raster frame the tools,
    // the panel and (through the binding providers) the layers are the
    // raster ones. None of the tools is armed on entry: the first click
    // inspects. A command that asks for one ("paint on this image")
    // names it on entry.
    toolIds: options.toolIds,
    // The context's OWN panel, not the host panels it serves (ADR 023).
    panelIds: options.panelIds,
    onEnter: (ctx) => {
      host.log.debug("rasterImage context entered");
      // D-05 (editor ADR 1215) — the host's "Edit image" enters this
      // context on any frame holding a picture, also one this session has
      // not taken in yet: take it in now. The host selected the frame.
      const source = session.sourceElement() as { id?: unknown } | null;
      const entered = ctx.id as unknown as { id?: unknown };
      if (stale || source?.id !== entered.id) {
        stale = false;
        entering = session.ingestSelection();
      }
      options.entered(ctx.id);
    },
    onExit: () => {
      host.log.debug("rasterImage context exited");
      options.left();
      // A host that applies drafts did so before it left; one that does
      // not hands the pixels to the document here.
      if (!drafts && session.state().uncommitted)
        void session.commitToDocument();
    },
    onCommit: () => {
      if (session.state().uncommitted) void session.commitToDocument();
    },
    onApply: apply,
    onSaveCopy: saveCopy,
    // Discard: the frame's picture taken in again, unchanged. The
    // document never had the draft.
    onCancel: () => {
      if (!session.state().uncommitted) return;
      stale = true;
      // At once: a save or a switch that follows must not commit it. (A
      // host without drafts commits on the way out.)
      if (drafts) session.discardDraft();
      const source = session.sourceElement() as { id?: unknown } | null;
      const selected = host.selection.get();
      const one =
        selected.length === 1 ? (selected[0] as { id?: unknown }) : null;
      if (source && one && one.id === source.id)
        void session.ingestSelection().then((ok) => {
          if (ok) stale = false;
        });
    },
    // HOST UNDO (ADR 012, the in-context tier): Cmd+Z steps the image's
    // own journal while the context is active; with nothing to undo the
    // hooks decline, so the keystroke never reaches the document
    // mid-session.
    onCanUndo: () => session.state().history?.canUndo ?? false,
    onCanRedo: () => session.state().history?.canRedo ?? false,
    onUndo: () => {
      if (!session.state().history?.canUndo) return false;
      void session.undo();
      return true;
    },
    onRedo: () => {
      if (!session.state().history?.canRedo) return false;
      void session.redo();
      return true;
    },
  };
  return {
    contribution: drafts
      ? withDraftCopy(
          contribution,
          draftCopyFor(session, () => entering),
        )
      : contribution,
    subscription,
    taken: () => entering,
  };
}

/** A journal step as a pending adjustment: "Exposure · +0.3 EV" reads as
 *  the label and its value where the step names one after a middle dot or
 *  a colon. */
export function pendingItem(step: string): EditContextPendingWork {
  const m = / · |: /.exec(step);
  if (!m || m.index === 0) return { label: step };
  const value = step.slice(m.index + m[0].length).trim();
  return value
    ? { label: step.slice(0, m.index), value }
    : { label: step.slice(0, m.index) };
}
