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

// What the web frame's control bar shows (Direct Layout 09.69): the frame
// the edit context was entered on, whether the Web source panel holds an
// unsaved draft of it (read from the draft store the panel keeps, compared
// with the source the document holds), and the families the previewed
// source uses that the document has no font for (the preview draws them in
// a substitute). A plain subscribe/snapshot pair the controls read.

import type {
  BundleHost,
  Disposable,
  EditContextContribution,
  ElementId,
} from "@paged-media/plugin-api";
import {
  asFrameTarget,
  fontParity,
  sourceKeyFor,
  type WebFrameSource,
} from "../../../web-model/src";

import type { DraftStore } from "../panels/draft-store";
import { watchDocumentFonts } from "../panels/font-watch";
import { loadWebSource } from "../source-part";
import { saveRequestsFor } from "./save-requests";

export interface FrameBarSnapshot {
  /** The frame the context was entered on; null outside it. */
  frame: ElementId | null;
  /** The draft store's key of that frame. */
  key: string | null;
  /** `draft`: the panel holds a draft that differs from the saved source;
   *  `saved`: it does not; `unknown`: the saved source is not read yet. */
  state: "unknown" | "saved" | "draft";
  /** Families the previewed source (the draft, else the saved source)
   *  uses that the document has no font for. */
  missingFonts: readonly string[];
}

export interface FrameBarModel extends Disposable {
  /** The edit context, its enter and exit followed. */
  track(context: EditContextContribution): EditContextContribution;
  get(): FrameBarSnapshot;
  subscribe(listener: () => void): () => void;
  /** Ask the source panel to save the draft (it opens for it). */
  save(): boolean;
}

const NONE: FrameBarSnapshot = {
  frame: null,
  key: null,
  state: "unknown",
  missingFonts: [],
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export function frameBarModel(
  host: BundleHost,
  drafts: DraftStore,
  sourcePanel: string,
): FrameBarModel {
  let frame: ElementId | null = null;
  let key: string | null = null;
  let saved: WebFrameSource | null = null;
  let families: string[] = [];
  let snapshot = NONE;
  let read = 0;
  let watches: Disposable[] = [];
  const listeners = new Set<() => void>();

  const update = () => {
    const draft = key ? drafts.get(key) : undefined;
    const state: FrameBarSnapshot["state"] =
      frame === null || saved === null
        ? "unknown"
        : draft !== undefined && !same(draft, saved)
          ? "draft"
          : "saved";
    const css = (state === "draft" ? draft : saved)?.css ?? "";
    // No font registry says nothing about a family (as the panel's lint).
    const missingFonts =
      families.length > 0 ? fontParity(css, families).unregistered : [];
    const next: FrameBarSnapshot = { frame, key, state, missingFonts };
    if (same(next, snapshot)) return;
    snapshot = next;
    for (const l of [...listeners]) l();
  };

  const reload = () => {
    const id = frame;
    const at = ++read;
    if (!id) return;
    void loadWebSource(host, id).then(
      (src) => {
        if (at !== read) return;
        saved = src;
        update();
      },
      () => {},
    );
  };

  // The draft store says when a draft is kept, changed or dropped where it
  // can (`subscribe`); otherwise the bar follows its `track` calls.
  const followDrafts = (): Disposable => {
    const store = drafts as DraftStore & {
      subscribe?: (listener: (key: string) => void) => () => void;
    };
    if (typeof store.subscribe === "function") {
      const off = store.subscribe(() => update());
      return { dispose: off };
    }
    const track = store.track;
    store.track = (k, draft, persisted) => {
      track.call(store, k, draft, persisted);
      if (k === key) update();
    };
    return {
      dispose() {
        store.track = track;
      },
    };
  };

  const enter = (id: ElementId) => {
    leave();
    const target = asFrameTarget(id);
    frame = id;
    key = target ? sourceKeyFor(target) : null;
    saved = null;
    watches = [
      followDrafts(),
      host.document.onDidChange(() => reload()),
      watchDocumentFonts(host, (f) => {
        families = f;
        update();
      }),
    ];
    reload();
    update();
  };

  function leave() {
    for (const w of watches.splice(0).reverse()) w.dispose();
    frame = null;
    key = null;
    saved = null;
    ++read;
    update();
  }

  return {
    track(context) {
      return {
        ...context,
        onEnter(ctx) {
          context.onEnter?.(ctx);
          enter(ctx.id);
        },
        onExit(ctx) {
          context.onExit?.(ctx);
          leave();
        },
      };
    },
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    save() {
      if (snapshot.state !== "draft" || !snapshot.key) return false;
      saveRequestsFor(drafts).request(snapshot.key);
      if (host.supports("shell.openPanel@1")) host.shell.openPanel(sourcePanel);
      return true;
    },
    dispose() {
      leave();
      listeners.clear();
    },
  };
}
