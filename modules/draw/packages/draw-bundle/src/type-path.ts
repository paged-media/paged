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

// Type on a path, as the tool and its bar share it (Direct Layout 09.43,
// 10.07): the story that will run, the path it will run along, where the
// glyphs sit and which way they read, and the preview: the path outlined,
// an arrow the way the text will read and the story's first words beside
// it. Nothing is written while the preview shows: cancelling leaves a
// framed story in its frame, and attaching is one undo step.
//
// One state per editor (`typePathState`), so a click of the tool and the
// bar's buttons set the same preview.

import type {
  BundleHost,
  Disposable,
  ElementId,
  OverlayLayer,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";
import { contourRanges } from "@paged-media/vector-geometry";

import { BAR } from "./bar/messages";
import {
  createBarStore,
  createLiveRead,
  selectionNow,
  watchSelectionAndDocument,
  type BarStore,
  type LiveRead,
} from "./bar/store";
import { readDistortTargets } from "./commands/distort-shared";
import {
  applyAttachTextToPath,
  attachableStories,
  onTextOnPathStoryChange,
  pathHostRefusal,
  pickStory,
  textOnPathOf,
  type AttachableStory,
  type FlipPathEffect,
  type PathTypeAlignment,
} from "./commands/text-on-path";
import { linkIndex } from "./link-index";
import { editorOf, hostHere } from "./open-document";

export type PathPosition = "above" | "center" | "below";

/** Where the glyphs sit: on the path (above it), centred on it, or hung
 *  below it. */
export const POSITION_ALIGNMENT: Record<PathPosition, PathTypeAlignment> = {
  above: "BaselinePathType",
  center: "CenterPathType",
  below: "AscenderPathType",
};

/** A story the bar offers. */
export interface OfferedStory {
  id: string;
  /** Its first words, else its id. */
  label: string;
  words: number;
  framed: boolean;
}

export interface TypePathReading {
  /** The free stories, then those in text frames (`framed`), which move
   *  onto the path and leave their frames an empty story. */
  stories: readonly OfferedStory[];
  /** The story Attach would run: the chosen one, or the only free one. */
  storyId: string | null;
  destination: {
    id: ElementId;
    name: string;
    /** Why it cannot take the story, or null. */
    refusal: string | null;
  } | null;
}

export interface TypePathState {
  target: LiveRead<TypePathReading>;
  position: BarStore<PathPosition>;
  flip: BarStore<FlipPathEffect>;
  /** The path the story is previewed on (null: no preview). */
  preview: BarStore<ElementId | null>;
}

const LABEL_CHARS = 32;
/** Screen px between the path's start and the story's first words. */
const LABEL_OFFSET_PX = 12;

export const sameElement = (a: ElementId | null, b: ElementId | null) =>
  a !== null &&
  b !== null &&
  a.kind === b.kind &&
  JSON.stringify((a as { id: unknown }).id) ===
    JSON.stringify((b as { id: unknown }).id);

const wordsIn = (text: string) =>
  text.split(/\s+/).filter((w) => w.length > 0).length;

async function storyText(host: BundleHost, id: string): Promise<string> {
  try {
    const content = await host.document.storyContent(id);
    return (content?.paragraphs ?? [])
      .map((p) => p.runs.map((r) => r.text).join(""))
      .join("\n");
  } catch {
    return "";
  }
}

async function offeredStory(
  host: BundleHost,
  { story, framed }: AttachableStory,
): Promise<OfferedStory> {
  const text = await storyText(host, story.selfId);
  return {
    id: story.selfId,
    label: text.trim().slice(0, LABEL_CHARS) || story.selfId,
    words: wordsIn(text),
    framed,
  };
}

/** The path the story would run along: the first selected object that is
 *  no text frame, or why it cannot take a story. A selected text frame
 *  that holds the chosen story is where the words come from, not where
 *  they go: no destination yet. */
async function readDestination(
  host: BundleHost,
  sourceFrames: readonly string[],
): Promise<TypePathReading["destination"]> {
  const ids = selectionNow(host);
  const id = ids.find((e) => e.kind !== "textFrame") ?? ids[0];
  if (!id) return null;
  if (
    id.kind === "textFrame" &&
    sourceFrames.includes(String((id as { id: unknown }).id))
  )
    return null;
  let refusal = pathHostRefusal(id.kind) ? t(BAR.ineligible) : null;
  if (!refusal && textOnPathOf(await linkIndex(host).envelopeOf(id)))
    refusal = t(BAR.carriesText);
  const props = await host.document.elementProperties(id).catch(() => null);
  return {
    id,
    name: props?.name ?? `${props?.kind ?? id.kind} ${String(id.id)}`,
    refusal,
  };
}

/** The story and the destination, read now. */
export async function readTypePath(host: BundleHost): Promise<TypePathReading> {
  const offered = await attachableStories(host);
  const storyId = pickStory(offered);
  const frames = offered.find((s) => s.story.selfId === storyId)?.frames ?? [];
  return {
    stories: await Promise.all(offered.map((s) => offeredStory(host, s))),
    storyId,
    destination: await readDestination(host, frames),
  };
}

const states = new WeakMap<object, TypePathState>();

/** The editor's one type-on-a-path state. */
export function typePathState(host: BundleHost): TypePathState {
  const editor = editorOf(host);
  const held = states.get(editor);
  if (held) return held;
  const made: TypePathState = {
    target: createLiveRead<TypePathReading>(
      { stories: [], storyId: null, destination: null },
      () => readTypePath(host),
      (changed) => {
        const watched = watchSelectionAndDocument(host, changed);
        const chosen = onTextOnPathStoryChange(changed);
        return () => {
          watched();
          chosen();
        };
      },
    ),
    position: createBarStore<PathPosition>("above"),
    flip: createBarStore<FlipPathEffect>("NotFlipped"),
    preview: createBarStore<ElementId | null>(null),
  };
  states.set(editor, made);
  return made;
}

/** What the preview draws: the path, dashed; an arrow at its start the way
 *  the text will read; the story's first words and its length beside it. */
export function typePathPreview(
  outline: Extract<ToolPreviewShape, { anchors: unknown }>,
  flip: FlipPathEffect,
  story: OfferedStory | null,
  labelOffsetPt: number,
): ToolPreviewShape[] {
  const pts = outline.anchors.map((a) => a.anchor);
  const order = flip === "Flipped" ? [...pts].reverse() : pts;
  const [a, b] = [order[0]!, order[1]!];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const tip: [number, number] = [a[0] + ux * 18, a[1] + uy * 18];
  const wing = (s: number): [number, number] => [
    tip[0] - ux * 6 - uy * 4 * s,
    tip[1] - uy * 6 + ux * 4 * s,
  ];
  const at = (p: [number, number]) => ({ anchor: p, left: p, right: p });
  return [
    { ...outline, dashed: true },
    {
      pageId: outline.pageId,
      anchors: [at(a), at(tip), at(wing(1)), at(tip), at(wing(-1))],
      close: false,
    },
    ...(story
      ? [
          {
            kind: "text" as const,
            pageId: outline.pageId,
            x: a[0],
            y: a[1] - labelOffsetPt,
            text: t(BAR.previewWords, {
              text:
                story.label.length >= LABEL_CHARS
                  ? `${story.label.trimEnd()}…`
                  : story.label,
              count: story.words,
            }),
            size: 11,
            background: true,
          },
        ]
      : []),
  ];
}

/** The story the editor would run, previewed on `path`; null when the path
 *  or the story is not there to preview. */
export async function previewOn(
  host: BundleHost,
  state: TypePathState,
  path: ElementId,
): Promise<ToolPreviewShape[] | null> {
  const [drawn] = await readDistortTargets(host, [path]);
  if (!drawn || drawn.page.anchors.length < 2) return null;
  const offered = await attachableStories(host);
  const picked = pickStory(offered);
  const source = offered.find((s) => s.story.selfId === picked);
  if (!source) return null;
  // The text runs along the path's first contour.
  const { anchors, subpathStarts, subpathOpen } = drawn.page;
  const [from, to] = contourRanges(anchors.length, subpathStarts)[0]!;
  return typePathPreview(
    {
      pageId: drawn.pageId,
      anchors: anchors.slice(from, to).map((a) => ({
        anchor: [a.anchor[0], a.anchor[1]],
        left: [a.left[0], a.left[1]],
        right: [a.right[0], a.right[1]],
      })),
      close: !(subpathOpen?.[0] ?? false),
    },
    state.flip.get(),
    await offeredStory(host, source),
    host.viewport.pxToPt(LABEL_OFFSET_PX),
  );
}

/** Draw the preview while there is one, whoever set it, and end it when
 *  its path leaves the selection (Escape, a click elsewhere). */
export function followTypePathPreview(
  host: BundleHost,
  state: TypePathState,
): Disposable {
  let layer: OverlayLayer | null = null;
  let turn = 0;
  let stop: (() => void) | null = null;
  const draw = () => {
    const mine = ++turn;
    const path = state.preview.get();
    if (!path) return;
    void previewOn(hostHere(host), state, path).then((shapes) => {
      if (mine !== turn) return;
      if (!shapes) return state.preview.set(null);
      layer ??= host.overlay.layer();
      layer.set(shapes);
    });
  };
  const changed = () => {
    if (!state.preview.get()) {
      turn++;
      layer?.dispose();
      layer = null;
      stop?.();
      stop = null;
      return;
    }
    if (!stop) {
      const subs = [
        host.selection.onDidChange((ids) => {
          if (!ids.some((id) => sameElement(id, state.preview.get())))
            state.preview.set(null);
        }),
        host.document.onDidChange(draw),
      ];
      const offs = [state.flip.subscribe(draw), onTextOnPathStoryChange(draw)];
      stop = () => {
        subs.forEach((s) => s.dispose());
        offs.forEach((off) => off());
      };
    }
    draw();
  };
  const off = state.preview.subscribe(changed);
  return {
    dispose() {
      off();
      state.preview.set(null);
      changed();
    },
  };
}

/** Attach the story to the destination: one undo step. */
export async function attachTypePath(
  host: BundleHost,
  state: TypePathState,
): Promise<boolean> {
  const here = hostHere(host);
  const read = await readTypePath(here);
  if (!read.storyId || !read.destination || read.destination.refusal)
    return false;
  const ref = await applyAttachTextToPath(here, {
    elementId: read.destination.id,
    storyId: read.storyId,
    pathTypeAlignment: POSITION_ALIGNMENT[state.position.get()],
    flipPathEffect: state.flip.get(),
  });
  state.preview.set(null);
  state.target.refresh();
  return ref !== null;
}
