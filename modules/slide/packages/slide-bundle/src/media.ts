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

// Video and audio (slide ADR 718). A movie or sound is a picture frame
// whose medium the engine keeps (engine ADR 1027): the picture is its
// poster, which is all the engine draws; the medium is a part of the
// document (extensions ADR 345, amendment 1, `host.media.store`) and the frame's
// `frameMedia` says how it plays. Insert ▸ Video… / Audio… place one on the
// active slide, its poster the video's first frame (a sound gets an icon),
// in one undo step. The show plays the media over their frames
// (show/media-player.ts) and the video export mixes their sound and draws
// their frames (show/offline.ts).

import type {
  BundleHost,
  ElementId,
  MediaItem,
  MediaRead,
} from "@paged-media/plugin-api";

import type { Box, EffectInfo } from "./anim/model.js";
import { idOf, type PageShapes } from "./anim/shapes.js";
import type { DeckModel } from "./model.js";

/** What Insert ▸ Video… asks the picker for. */
export const VIDEO_ACCEPT: readonly string[] = [
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".ogv",
  "video/*",
];

/** What Insert ▸ Audio… asks the picker for. */
export const AUDIO_ACCEPT: readonly string[] = [
  ".mp3",
  ".m4a",
  ".wav",
  ".aac",
  ".ogg",
  ".oga",
  ".flac",
  ".weba",
  "audio/*",
];

/** A medium's first frame and length, read by the browser: a PNG of the
 *  first frame (a video) and the duration. Nulls where there is no DOM or
 *  the browser cannot decode it. */
export async function probeMedia(
  bytes: Uint8Array,
  mime: string,
  kind: "movie" | "sound",
): Promise<{
  poster: Uint8Array | null;
  width: number;
  height: number;
  durationMs: number | null;
}> {
  const none = { poster: null, width: 0, height: 0, durationMs: null };
  if (typeof document === "undefined" || typeof URL === "undefined")
    return none;
  const url = URL.createObjectURL(
    new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }),
  );
  try {
    const el = document.createElement(kind === "movie" ? "video" : "audio");
    el.preload = "auto";
    el.muted = true;
    el.src = url;
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000);
      el.addEventListener(
        "loadeddata",
        () => {
          clearTimeout(timer);
          resolve(true);
        },
        { once: true },
      );
      el.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          resolve(false);
        },
        { once: true },
      );
    });
    if (!ready) return none;
    const durationMs = Number.isFinite(el.duration)
      ? Math.round(el.duration * 1000)
      : null;
    if (kind === "sound" || !(el instanceof HTMLVideoElement))
      return { ...none, durationMs };
    const w = el.videoWidth;
    const h = el.videoHeight;
    if (!(w > 0 && h > 0)) return { ...none, durationMs };
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")?.drawImage(el, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/png"),
    );
    const poster = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
    return { poster, width: w, height: h, durationMs };
  } catch {
    return none;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A sound's icon: a 96 × 96 PNG, a speaker in PowerPoint's blue; null
 *  without a canvas. */
async function soundIcon(): Promise<Uint8Array | null> {
  if (typeof document !== "undefined") {
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 96;
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = "#2f5597";
        g.beginPath();
        g.moveTo(14, 36);
        g.lineTo(34, 36);
        g.lineTo(58, 14);
        g.lineTo(58, 82);
        g.lineTo(34, 60);
        g.lineTo(14, 60);
        g.closePath();
        g.fill();
        g.strokeStyle = "#2f5597";
        g.lineWidth = 6;
        for (const r of [14, 26]) {
          g.beginPath();
          g.arc(58, 48, r, -0.9, 0.9);
          g.stroke();
        }
        const blob = await new Promise<Blob | null>((r) =>
          c.toBlob(r, "image/png"),
        );
        if (blob) return new Uint8Array(await blob.arrayBuffer());
      }
    } catch {
      // no canvas after all
    }
  }
  return null;
}

export interface InsertMediaArgs {
  /** The slide (default: the active one). */
  slide?: string;
  /** Its centre on the slide and its size, pt. */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  /** When it plays in the show (default: on click). */
  play?: "onClick" | "auto";
}

/** Insert the movie or sound file `name` with the content `bytes`: its
 *  frame's address. The medium is stored in the document first (not
 *  undoable, like any part); the frame, its poster and its medium are one
 *  undo step. */
export async function insertMedia(
  host: BundleHost,
  model: DeckModel,
  bytes: Uint8Array,
  name: string,
  args: InsertMediaArgs,
): Promise<string> {
  type MediaType = { mime: string; kind: "movie" | "sound" };
  const type = await model.run<MediaType>("mediaType", { name }, host);
  const { poster: frame, ...probe } = await probeMedia(
    bytes,
    type.mime,
    type.kind,
  );
  const poster = frame ?? (type.kind === "sound" ? await soundIcon() : null);
  const source = await host.media.store(bytes, type);
  const { media } = await model.run<{ media: string }>(
    "insertMedia",
    { ...args, ...probe, name, source, poster: poster !== null },
    host,
    poster ?? undefined,
  );
  return media;
}

// ------------------------------------------------------------ the show

/** A medium of a slide as the show plays it. */
export interface ShowMedia {
  /** The frame. */
  element: ElementId;
  /** Its page area, pt. */
  box: Box;
  media: MediaItem;
  /** The build step it starts at (0: with the slide), or null: when it
   *  is clicked. */
  step: number | null;
  /** How long after that step it starts, ms. */
  beginMs: number;
}

/** When a medium starts: the slide's `mediacall` effect on its frame (its
 *  click group and offset, or a click on a trigger), else its own `play`
 *  (automatically with the slide, or when it is clicked). */
export function mediaStart(
  media: MediaItem,
  frame: string,
  key: string | null,
  effects: readonly EffectInfo[] | undefined,
): { step: number | null; beginMs: number } {
  const e = effects?.find(
    (x) =>
      x.presetClass === "mediacall" &&
      (x.target.item === frame || (key !== null && x.target.key === key)),
  );
  if (e) {
    if (e.trigger) return { step: null, beginMs: 0 };
    return { step: e.clickGroup, beginMs: Math.max(0, e.beginMs) };
  }
  return media.play === "auto"
    ? { step: 0, beginMs: 0 }
    : { step: null, beginMs: 0 };
}

/** The movie and sound frames of each page, read once for a show. */
export async function pageMedia(
  host: BundleHost,
  pages: ReadonlyMap<string, PageShapes>,
): Promise<
  Map<string, { item: PageShapes["items"][number]; media: MediaItem }[]>
> {
  const out = new Map<
    string,
    { item: PageShapes["items"][number]; media: MediaItem }[]
  >();
  for (const [pageId, page] of pages) {
    for (const item of page.items) {
      if (item.id.kind !== "rectangle") continue;
      const props = await host.document.elementProperties(item.id);
      const row = props?.entries.find((e) => e.path === "frameMedia");
      const v = row?.value as {
        type?: string;
        value?: MediaItem | null;
      } | null;
      if (v?.type !== "media" || !v.value) continue;
      const list = out.get(pageId) ?? [];
      list.push({ item, media: v.value });
      out.set(pageId, list);
    }
  }
  return out;
}

/** The media a show slide plays. */
export function showMediaOf(
  found: readonly { item: PageShapes["items"][number]; media: MediaItem }[],
  effects: readonly EffectInfo[] | undefined,
): ShowMedia[] {
  return found.map(({ item, media }) => ({
    element: item.id,
    box: item.box,
    media,
    ...mediaStart(media, idOf(item.id), item.key, effects),
  }));
}

/** Read a medium for playing. */
export type MediaReader = (element: ElementId) => Promise<MediaRead | null>;
