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

// The TYPE ON A PATH tool (Direct Layout 10.07): the text and the path are
// seen before anything changes.
//
//   · with a text frame selected, or on a click into one, its story is the
//     one that will run; else the story chosen on the bar, else the only
//     free one. Several free stories and none chosen: a refusal that says
//     so. It never guesses: the wrong text on a path is silent damage;
//   · over a Rectangle / GraphicLine / Polygon the pointer shows what would
//     happen there: the path outlined, an arrow the way the text reads, the
//     story's first words;
//   · a click selects that path and keeps the preview on it (the bar's
//     Preview); a second click on it, Enter or the bar's Attach story
//     attaches (one batch, one undo step: `commands/text-on-path.ts` has
//     the measurements and the whole honest scope). Escape, the bar's
//     Cancel, a click elsewhere or another tool ends the preview with
//     nothing written: a story in a frame stays in it;
//   · ALT+click on a path that carries text DETACHES it, story preserved.
//     Alt is the modifier this repo already uses for "the other half of
//     the gesture" (Shape Builder subtract, eyedropper sample-only);
//   · a click on empty canvas is a debug no-op.
//
// The preview draws the path and names the words; it does not set the
// glyphs along it: that is the renderer's text-path pass, which the
// overlay has no door to.
//
// KIND GATE: what core does not accept is refused with the reason, but the
// gate that DECIDES is still the engine's: the tool only pre-explains the
// likely refusal for the kinds it can name locally, and every other case
// rides the op and reports the engine's own sentence.

import type {
  BundleHost,
  CanvasPointerEvent,
  Disposable,
  ElementId,
  GestureHandler,
} from "@paged-media/plugin-api";

import {
  BIND_TEXT_ON_PATH_STATUS,
  BIND_TEXT_ON_PATH_STORY,
  applyDetachTextFromPath,
  onTextOnPathStoryChange,
  pathHostRefusal,
  resolveAttachStory,
  setTextOnPathStory,
  storyInFrame,
  textOnPathOf,
} from "../commands/text-on-path";
import { hostHere, publishOnScreen } from "../open-document";
import {
  attachTypePath,
  previewOn,
  sameElement,
  typePathState,
} from "../type-path";

/** The label every log line from this tool carries. */
export const TYPE_ON_PATH_LABEL = "typeOnPath";

/**
 * Build the Type-on-a-Path click handler (B-17: every engine touch
 * rides the `host.*` facades — hitTest / getMetadata / mutate).
 */
export function createTypeOnPathHandler(host: BundleHost): GestureHandler {
  const state = typePathState(host);
  let subs: Disposable[] = [];
  // Hovers coalesce: only the newest is resolved.
  let hoverPending: CanvasPointerEvent | null = null;
  let hoverRunning = false;
  let hoverSeq = 0;

  /** Publish what a click WOULD place, so the readout is honest before
   *  the click rather than after. One document read per refresh, so it
   *  runs on activate and on a change, never per pointermove. */
  const refreshStory = async (): Promise<void> => {
    const here = hostHere(host);
    const resolved = await resolveAttachStory(here);
    // Put away meanwhile: the readout is empty, and stays so.
    if (subs.length === 0) return;
    publishOnScreen(here, BIND_TEXT_ON_PATH_STORY, resolved.storyId);
  };

  /** A selected text frame says which story runs: its own. */
  const takeStoryOf = async (ids: readonly ElementId[]): Promise<boolean> => {
    if (ids.length !== 1 || ids[0]!.kind !== "textFrame") return false;
    const story = await storyInFrame(hostHere(host), ids[0]!);
    if (!story || subs.length === 0) return false;
    setTextOnPathStory(story);
    return true;
  };

  const elementAt = async (
    here: BundleHost,
    e: CanvasPointerEvent,
  ): Promise<ElementId | null> => {
    if (!e.pageId || !e.pagePoint) return null;
    try {
      return (
        (await here.document.hitTest(e.pageId, e.pagePoint, "frame"))
          ?.element ?? null
      );
    } catch {
      return null;
    }
  };

  const clearHover = () => {
    hoverSeq++;
    hoverPending = null;
    host.overlay.setToolPreviews(null);
  };

  const showAt = async (e: CanvasPointerEvent): Promise<void> => {
    const mine = ++hoverSeq;
    const here = hostHere(host);
    const hit = await elementAt(here, e);
    const takes =
      hit !== null &&
      !pathHostRefusal(hit.kind) &&
      // The kept preview is drawn on its path already.
      !sameElement(hit, state.preview.get()) &&
      !textOnPathOf(await here.document.getMetadata(hit).catch(() => null));
    const shapes = takes ? await previewOn(here, state, hit) : null;
    if (mine === hoverSeq) host.overlay.setToolPreviews(shapes);
  };

  const hover = async (): Promise<void> => {
    if (hoverRunning) return;
    hoverRunning = true;
    while (hoverPending) {
      const e = hoverPending;
      hoverPending = null;
      await showAt(e).catch((err) =>
        host.log.debug(`${TYPE_ON_PATH_LABEL}: ${String(err)}`),
      );
    }
    hoverRunning = false;
  };

  const act = async (e: CanvasPointerEvent): Promise<void> => {
    const here = hostHere(host);
    const hit = await elementAt(here, e);
    if (!hit) {
      host.log.debug(`${TYPE_ON_PATH_LABEL}: nothing under the click — no-op`);
      return;
    }
    if (await takeStoryOf([hit])) {
      state.preview.set(null);
      await here.selection.set([hit]);
      return;
    }
    const refusal = pathHostRefusal(hit.kind);
    if (refusal) {
      host.log.warn(`${TYPE_ON_PATH_LABEL}: ${refusal}`);
      return;
    }
    const env = await here.document.getMetadata(hit).catch(() => null);
    const existing = textOnPathOf(env);
    if (e.modifiers.alt) {
      // ALT = the inverse half of the gesture.
      if (!existing) {
        host.log.debug(
          `${TYPE_ON_PATH_LABEL}: alt+click detaches, but this path carries no ` +
            "text — no-op",
        );
        return;
      }
      await applyDetachTextFromPath(here, { elementId: hit });
      await refreshStory();
      return;
    }
    if (existing) {
      host.log.warn(
        `${TYPE_ON_PATH_LABEL}: this path already carries story ` +
          `${existing.story} — one story per path here (the wire's detach ` +
          "takes slot 0, so a second entry would be unreachable). Alt+click to " +
          "detach it first",
      );
      return;
    }
    if (sameElement(hit, state.preview.get())) {
      await attach();
      return;
    }
    const story = await resolveAttachStory(here);
    if (story.storyId === null) {
      host.log.warn(`${TYPE_ON_PATH_LABEL}: ${story.reason}`);
      publishOnScreen(here, BIND_TEXT_ON_PATH_STATUS, story.reason);
      return;
    }
    // Selected first: the preview is of the selected path.
    await here.selection.set([hit]);
    if (subs.length > 0) state.preview.set(hit);
  };

  const attach = async (): Promise<void> => {
    await attachTypePath(host, state);
    await refreshStory();
  };

  return {
    onActivate() {
      for (const s of subs) s.dispose();
      const off = onTextOnPathStoryChange(() => void refreshStory());
      subs = [
        host.document.onDidChange(() => void refreshStory()),
        host.selection.onDidChange((ids) => void takeStoryOf(ids)),
        { dispose: off },
      ];
      void takeStoryOf(host.selection.get()).then(() => refreshStory());
    },
    onDeactivate(reason) {
      clearHover();
      if (reason === "suspend") return;
      for (const s of subs) s.dispose();
      subs = [];
      state.preview.set(null);
      host.bindings.publish(BIND_TEXT_ON_PATH_STORY, null);
    },
    onPointerDown() {
      // The click acts on pointer UP, so a drag that starts on a path and
      // ends elsewhere is not a silent attach.
    },
    onPointerMove(e: CanvasPointerEvent) {
      hoverPending = e;
      void hover();
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (e.button !== 0) return;
      clearHover();
      void act(e);
    },
    onKey(e: KeyboardEvent) {
      if (!state.preview.get()) return;
      if (e.key === "Enter") void attach();
      if (e.key === "Escape") state.preview.set(null);
    },
  };
}
