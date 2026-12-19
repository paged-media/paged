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

// The live-content verbs of slide W4 as commands: Insert ▸ Pictures… and
// Insert ▸ Icons… (pictures.ts), Copy and Paste formatting, the format
// painter (format-painter.ts; Ctrl+Shift+C / Ctrl+Shift+V and their Cmd
// twins, in a deck), and the SmartArt text pane (smartart.ts). Each palette
// command has a typed twin of the same id (ADR 323), so a script and the
// CLI do what the palette does; SmartArt's points are also read and
// written by two typed commands of their own.

import type {
  BundleHost,
  Disposable,
  ElementId,
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";
import { base64ToBytes, documentStays, hostHere } from "@paged-media/helpers";
import {
  fromElementId,
  parseAddress,
  toElementId,
} from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import type { SlideEngine } from "./engine.js";
import {
  copyFormat,
  pasteFormat,
  PainterMode,
  type CopiedFormat,
} from "./format-painter.js";
import { CONTENT } from "./messages.js";
import { routeExtras, type SlideMenuRow } from "./menu-routes.js";
import { insertPicture, PICTURE_ACCEPT } from "./pictures.js";
import { AUDIO_ACCEPT, insertMedia, VIDEO_ACCEPT } from "./media.js";
import { setPointText, smartArtAt } from "./smartart.js";

import insertPictureArgs from "../schema/insert-picture.args.json" with { type: "json" };
import insertPictureResult from "../schema/insert-picture.result.json" with { type: "json" };
import insertMediaArgs from "../schema/insert-media.args.json" with { type: "json" };
import insertMediaResult from "../schema/insert-media.result.json" with { type: "json" };
import formatArgs from "../schema/format.args.json" with { type: "json" };
import appliedResult from "../schema/applied.result.json" with { type: "json" };
import presentedResult from "../schema/presented.result.json" with { type: "json" };
import emptyStruct from "../schema/empty.json" with { type: "json" };
import smartArtArgs from "../schema/smartart.args.json" with { type: "json" };
import smartArtResult from "../schema/smartart.result.json" with { type: "json" };
import setSmartArtTextArgs from "../schema/set-smartart-text.args.json" with { type: "json" };

const P = "media.paged.slide";
const C = `${P}.command`;

/** The palette commands (each with a typed twin of the same id). */
export const CONTENT_CMD = {
  insertPicture: `${C}.insertPicture`,
  insertIcon: `${C}.insertIcon`,
  insertVideo: `${C}.insertVideo`,
  insertAudio: `${C}.insertAudio`,
  copyFormat: `${C}.copyFormat`,
  pasteFormat: `${C}.pasteFormat`,
  formatPainter: `${C}.formatPainter`,
  formatPainterOff: `${C}.formatPainterOff`,
  smartArtText: `${C}.smartArtText`,
} as const;

/** The typed commands only scripts run. */
export const CONTENT_TYPED = {
  smartArtPoints: `${P}.smartArtPoints`,
  setSmartArtText: `${P}.setSmartArtText`,
} as const;

/** `[path, command, group, order, formerPaths]`: Insert ▸ Slide media ▸
 *  Pictures…, Icons…, Video… and Audio… after Shapes… (60); the format
 *  painter and the text pane in Presentations' Slide editing section
 *  (menu-routes.ts). */
export const CONTENT_MENU: SlideMenuRow[] = [
  [
    "Insert/Slide media/Pictures…",
    CONTENT_CMD.insertPicture,
    "content",
    61,
    ["Insert/Pictures…"],
  ],
  [
    "Insert/Slide media/Icons…",
    CONTENT_CMD.insertIcon,
    "content",
    62,
    ["Insert/Icons…"],
  ],
  [
    "Presentations/Format Painter",
    CONTENT_CMD.formatPainter,
    "format",
    165,
    ["Slide/Format Painter"],
  ],
  [
    "Insert/Slide media/Video…",
    CONTENT_CMD.insertVideo,
    "content",
    63,
    ["Insert/Video…"],
  ],
  [
    "Insert/Slide media/Audio…",
    CONTENT_CMD.insertAudio,
    "content",
    64,
    ["Insert/Audio…"],
  ],
  [
    "Presentations/Copy formatting",
    CONTENT_CMD.copyFormat,
    "format",
    170,
    ["Slide/Copy formatting"],
  ],
  [
    "Presentations/Paste formatting",
    CONTENT_CMD.pasteFormat,
    "format",
    175,
    ["Slide/Paste formatting"],
  ],
  [
    "Presentations/SmartArt text pane",
    CONTENT_CMD.smartArtText,
    "format",
    180,
    ["Slide/SmartArt text pane"],
  ],
];

/** PowerPoint's format painter keys, a Cmd chord with its Ctrl twin,
 *  scoped to the deck (in text too: they copy the text's formatting). */
export const FORMAT_KEYS: readonly [string, string][] = [
  ["cmd+shift+c", CONTENT_CMD.copyFormat],
  ["ctrl+shift+c", CONTENT_CMD.copyFormat],
  ["cmd+shift+v", CONTENT_CMD.pasteFormat],
  ["ctrl+shift+v", CONTENT_CMD.pasteFormat],
];

/** What Insert ▸ Icons… takes: SVG. */
export const ICON_ACCEPT: readonly string[] = [".svg", "image/svg+xml"];

export interface ContentDeps {
  engine: () => Promise<SlideEngine>;
  /** The active slide's page id, or null. */
  activePage(): string | null;
  /** Raise the SmartArt text pane; false where there is no panel door. */
  openTextPane(): boolean;
  /** Raise the Icons panel; false where there is none (the picker then). */
  openIconsPanel?(): boolean;
}

/** The format painter's clipboard: what Copy formatting took. */
export class FormatClipboard {
  copied: CopiedFormat | null = null;
}

const typed = <A, R>(
  id: string,
  title: string,
  args: unknown,
  result: unknown,
  handler: (a: A) => Promise<R> | R,
): TypedCommandContribution =>
  ({
    id,
    title,
    args: args as ValueType,
    result: result as ValueType,
    handler: (_ctx: unknown, a: A) => handler(a ?? ({} as A)),
  }) as TypedCommandContribution;

/** A text value as a page id: a slide or page address, or a bare id. */
function pageIdOf(ref: string): string {
  const a = parseAddress(ref) as {
    kind: string;
    id?: string;
    objectKind?: string;
  } | null;
  if (a && (a.kind === "page" || a.kind === "plugin") && a.id) return a.id;
  return ref;
}

/** A text value as an element id: an element address. */
function elementOf(ref: string | undefined): ElementId | undefined {
  if (!ref) return undefined;
  const a = parseAddress(ref);
  const id = a ? toElementId(a) : null;
  if (!id) throw new Error(`unknownAddress: ${ref} is no page item`);
  return id;
}

async function pageSize(
  host: BundleHost,
  pageId: string,
): Promise<[number, number]> {
  const page = (
    await host.document.collection<{
      selfId: string;
      sizePt?: [number, number];
    }>("pages")
  ).find((p) => p.selfId === pageId);
  if (!page) throw new Error(`unknownAddress: no slide ${pageId}`);
  return page.sizePt ?? [960, 540];
}

/** Insert `bytes` on the slide `slide` (default: the active one) of the
 *  document `host` is kept on. */
async function placePicture(
  host: BundleHost,
  deps: ContentDeps,
  bytes: Uint8Array,
  a: { slide?: string; x?: number; y?: number; w?: number; h?: number },
  svgOnly = false,
): Promise<string> {
  const pageId = a.slide ? pageIdOf(a.slide) : deps.activePage();
  if (!pageId) throw new Error("failed: no slide is active");
  const engine = await deps.engine();
  const info = engine.picture(bytes);
  if (!info) throw new Error("failed: not a picture format the engine reads");
  if (svgOnly && info.format !== "svg")
    throw new Error("failed: an icon is an SVG");
  const size = await pageSize(host, pageId);
  const center: [number, number] | undefined =
    a.x !== undefined && a.y !== undefined ? [a.x, a.y] : undefined;
  const id = await insertPicture(host, engine, {
    bytes,
    pageId,
    pageSize: size,
    center,
    w: a.w,
    h: a.h,
  });
  if (!id) throw new Error("failed: the picture could not be inserted");
  return fromElementId(id);
}

/** Pick a file and insert it (the palette's Insert ▸ Pictures / Icons),
 *  centred on `at` (page pt) when given. */
export async function pickAndPlace(
  host: BundleHost,
  deps: ContentDeps,
  icon: boolean,
  at?: readonly [number, number],
): Promise<string | null> {
  if (!host.supports("shell.pickFile@1"))
    throw new Error("unavailable: this host has no file picker");
  // The slide the user was on when they asked: another document may be on
  // screen by the time a file is chosen.
  const here = hostHere(host);
  const slide = deps.activePage() ?? undefined;
  const [file] = await host.shell.pickFile({
    accept: [...(icon ? ICON_ACCEPT : PICTURE_ACCEPT)],
    multiple: false,
  });
  if (!file) return null; // cancelled
  return placePicture(
    here,
    deps,
    file.bytes,
    { slide, ...(at ? { x: at[0], y: at[1] } : {}) },
    icon,
  );
}

/** Insert the medium `bytes` (named `name`) on the slide `slide`
 *  (default: the active one), slide ADR 718. */
async function placeMedia(
  host: BundleHost,
  deps: ContentDeps,
  bytes: Uint8Array,
  name: string,
  a: {
    slide?: string;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    play?: "onClick" | "auto";
  },
): Promise<string> {
  const pageId = a.slide ? pageIdOf(a.slide) : deps.activePage();
  if (!pageId) throw new Error("failed: no slide is active");
  const size = await pageSize(host, pageId);
  const center: [number, number] | undefined =
    a.x !== undefined && a.y !== undefined ? [a.x, a.y] : undefined;
  const id = await insertMedia(host, {
    bytes,
    name,
    pageId,
    pageSize: size,
    center,
    w: a.w,
    h: a.h,
    play: a.play,
  });
  if (!id) throw new Error("failed: the medium could not be inserted");
  return fromElementId(id);
}

/** Pick a video or audio file and insert it (Insert ▸ Video / Audio). */
async function pickAndPlaceMedia(
  host: BundleHost,
  deps: ContentDeps,
  kind: "video" | "audio",
): Promise<string | null> {
  if (!host.supports("shell.pickFile@1"))
    throw new Error("unavailable: this host has no file picker");
  const here = hostHere(host);
  const slide = deps.activePage() ?? undefined;
  const [file] = await host.shell.pickFile({
    accept: [...(kind === "video" ? VIDEO_ACCEPT : AUDIO_ACCEPT)],
    multiple: false,
  });
  if (!file) return null; // cancelled
  return placeMedia(here, deps, file.bytes, file.name, { slide });
}

/** The typed commands of slide W4's content verbs. */
export function contentTypedCommands(
  host: BundleHost,
  deps: ContentDeps,
  clipboard: FormatClipboard,
): TypedCommandContribution[] {
  type PictureArgs = {
    data?: string;
    slide?: string;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
  };
  const picture = (icon: boolean) => async (a: PictureArgs) => {
    const address = a.data
      ? await placePicture(hostHere(host), deps, base64ToBytes(a.data), a, icon)
      : await pickAndPlace(host, deps, icon);
    if (!address) throw new Error("cancelled: no file was chosen");
    return { picture: address };
  };
  type MediaArgs = PictureArgs & { name?: string; play?: "onClick" | "auto" };
  const medium = (kind: "video" | "audio") => async (a: MediaArgs) => {
    const address = a.data
      ? await placeMedia(
          hostHere(host),
          deps,
          base64ToBytes(a.data),
          a.name ?? (kind === "video" ? "video.mp4" : "audio.m4a"),
          a,
        )
      : await pickAndPlaceMedia(host, deps, kind);
    if (!address) throw new Error("cancelled: no file was chosen");
    return { media: address };
  };
  const diagram = async (ref: string, here = host) => {
    const id = elementOf(ref);
    const art = id ? await smartArtAt(here, id) : null;
    if (!art) throw new Error(`unknownAddress: ${ref} is no SmartArt diagram`);
    return art;
  };
  return [
    typed(
      CONTENT_CMD.insertPicture,
      t(CONTENT.insertPicture),
      insertPictureArgs,
      insertPictureResult,
      picture(false),
    ),
    typed(
      CONTENT_CMD.insertIcon,
      t(CONTENT.insertIcon),
      insertPictureArgs,
      insertPictureResult,
      picture(true),
    ),
    typed(
      CONTENT_CMD.insertVideo,
      t(CONTENT.insertVideo),
      insertMediaArgs,
      insertMediaResult,
      medium("video"),
    ),
    typed(
      CONTENT_CMD.insertAudio,
      t(CONTENT.insertAudio),
      insertMediaArgs,
      insertMediaResult,
      medium("audio"),
    ),
    typed(
      CONTENT_CMD.copyFormat,
      t(CONTENT.copyFormat),
      formatArgs,
      appliedResult,
      async (a: { element?: string }) => {
        const copied = await copyFormat(hostHere(host), elementOf(a.element));
        if (copied) clipboard.copied = copied;
        return { applied: copied !== null };
      },
    ),
    typed(
      CONTENT_CMD.pasteFormat,
      t(CONTENT.pasteFormat),
      formatArgs,
      appliedResult,
      async (a: { element?: string }) => {
        if (!clipboard.copied)
          throw new Error("failed: no formatting was copied");
        const target = elementOf(a.element);
        return {
          applied: await pasteFormat(
            hostHere(host),
            clipboard.copied,
            target ? [target] : undefined,
          ),
        };
      },
    ),
    typed(
      CONTENT_CMD.smartArtText,
      t(CONTENT.smartArtText),
      emptyStruct,
      presentedResult,
      () => ({ presented: deps.openTextPane() }),
    ),
    typed(
      CONTENT_TYPED.smartArtPoints,
      t(CONTENT.smartArtPoints),
      smartArtArgs,
      smartArtResult,
      async (a: { diagram: string }) => ({
        points: (await diagram(a.diagram)).points,
      }),
    ),
    typed(
      CONTENT_TYPED.setSmartArtText,
      t(CONTENT.setSmartArtText),
      setSmartArtTextArgs,
      appliedResult,
      async (a: { diagram: string; point: string; text: string }) => {
        const here = hostHere(host);
        const art = await diagram(a.diagram, here);
        const pt = art.points.find((p) => p.id === a.point);
        if (!pt) throw new Error(`unknownAddress: no point ${a.point}`);
        if (!pt.shown)
          throw new Error(
            "failed: no shape of the diagram shows this point (there is no SmartArt layout engine)",
          );
        return { applied: await setPointText(here, art, a.point, a.text) };
      },
    ),
  ];
}

/** The palette commands, their menu entries and the format painter's keys.
 *  `deckOpen` and `slideActive` gate them (`when`). */
export function contributeContentCommands(
  host: BundleHost,
  deps: ContentDeps,
  clipboard: FormatClipboard,
  gates: { deckOpen: () => boolean; scopedKeys: boolean; deckContext: string },
): Disposable & { ids: ReadonlySet<string> } {
  const handles: Disposable[] = [];
  const ids = new Set<string>();
  const hasSelection = () => {
    try {
      return (
        host.selection.get().length > 0 ||
        (host.supports("text.selection@1") && host.text.selection() !== null)
      );
    } catch {
      return false;
    }
  };
  const whens = new Map<string, () => boolean>();
  const add = (
    id: string,
    title: string,
    when: () => boolean,
    handler: () => Promise<unknown> | unknown,
  ) => {
    ids.add(id);
    whens.set(id, when);
    handles.push(
      host.contribute.command({
        id,
        title,
        category: "Slide",
        when,
        handler: async () => {
          try {
            await handler();
          } catch (e) {
            host.log.warn(
              `paged.slide ${id}: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        },
      }),
    );
  };
  const slideActive = () => gates.deckOpen() && deps.activePage() !== null;
  add(CONTENT_CMD.insertPicture, t(CONTENT.insertPicture), slideActive, () =>
    pickAndPlace(host, deps, false),
  );
  // Insert ▸ Icons… opens the Icons panel (the bundled icons and a file),
  // or, without one, the file picker (ADR 723).
  add(CONTENT_CMD.insertIcon, t(CONTENT.insertIcon), slideActive, () =>
    deps.openIconsPanel?.() ? null : pickAndPlace(host, deps, true),
  );
  add(CONTENT_CMD.insertVideo, t(CONTENT.insertVideo), slideActive, () =>
    pickAndPlaceMedia(host, deps, "video"),
  );
  add(CONTENT_CMD.insertAudio, t(CONTENT.insertAudio), slideActive, () =>
    pickAndPlaceMedia(host, deps, "audio"),
  );
  add(
    CONTENT_CMD.copyFormat,
    t(CONTENT.copyFormat),
    () => gates.deckOpen() && hasSelection(),
    async () => {
      const copied = await copyFormat(hostHere(host));
      if (copied) clipboard.copied = copied;
      else host.log.info("paged.slide copyFormat: nothing is selected");
    },
  );
  add(
    CONTENT_CMD.pasteFormat,
    t(CONTENT.pasteFormat),
    () => gates.deckOpen() && clipboard.copied !== null && hasSelection(),
    async () => {
      if (clipboard.copied) await pasteFormat(hostHere(host), clipboard.copied);
    },
  );
  // The Format Painter (ADR 723): armed by the command, the next shape
  // clicked takes the formatting; the command twice in quick succession
  // (PowerPoint's double-click on the brush) keeps it on until Esc.
  const painter = new PainterMode();
  // An armed painter paints the document it was armed in: another one puts
  // it down, whose own selection may be heard before it is.
  let armedHere: () => boolean = () => true;
  handles.push(host.document.onDidOpen(() => painter.off()));
  // The copy is read asynchronously; a click that comes before it is done
  // waits for it.
  let arming: Promise<void> = Promise.resolve();
  let pending: Promise<void> | null = null;
  add(
    CONTENT_CMD.formatPainter,
    t(CONTENT.formatPainter),
    () => gates.deckOpen() && (painter.armed || hasSelection()),
    async () => {
      const now = Date.now();
      // A second invoke while the first copy is still being read is the
      // double-click: it waits for the painter to be armed, then locks it.
      if (pending) {
        await pending;
        if (painter.armed) painter.invoke(null, null, now);
        return;
      }
      if (painter.armed) {
        painter.invoke(null, null, now);
        return;
      }
      const source = host.selection.get()[0];
      const stays = documentStays(host);
      const arm = (async () => {
        const copied = await copyFormat(hostHere(host), source);
        if (!stays()) return;
        armedHere = stays;
        const mode = painter.invoke(
          copied,
          source ? String(source.id) : null,
          now,
        );
        if (mode === "off")
          host.log.info("paged.slide formatPainter: nothing is selected");
        else host.log.info(t(CONTENT.formatPainterArmed));
      })();
      pending = arm;
      arming = arm;
      try {
        await arm;
      } finally {
        pending = null;
      }
    },
  );
  add(
    CONTENT_CMD.formatPainterOff,
    t(CONTENT.formatPainterOff),
    () => painter.armed,
    () => painter.off(),
  );
  if (typeof host.selection?.onDidChange === "function")
    handles.push(
      host.selection.onDidChange((sel) => {
        const here = hostHere(host);
        void arming
          .then(() => {
            if (!armedHere()) painter.off();
            const go = painter.take(sel.map((e) => String(e.id)));
            if (!go) return;
            const targets = sel.filter((e) =>
              go.targets.includes(String(e.id)),
            );
            return pasteFormat(here, go.copied, targets);
          })
          .catch((err: unknown) =>
            host.log.warn(`paged.slide formatPainter: ${String(err)}`),
          );
      }),
    );
  handles.push({ dispose: () => painter.off() });
  add(CONTENT_CMD.smartArtText, t(CONTENT.smartArtText), gates.deckOpen, () => {
    if (!deps.openTextPane())
      host.log.info("paged.slide smartArtText: this host cannot raise a panel");
  });
  for (const [path, command, group, order, formerPaths] of CONTENT_MENU) {
    if (ids.has(command))
      handles.push(
        host.contribute.menu({
          path,
          command,
          group,
          order,
          formerPaths,
          ...routeExtras(path, group, formerPaths),
        }),
      );
  }
  if (gates.scopedKeys) {
    // Esc puts a locked (or armed) painter down.
    handles.push(
      host.contribute.keybinding({
        key: "escape",
        command: CONTENT_CMD.formatPainterOff,
        scope: { editContext: gates.deckContext },
        when: () => painter.armed,
      }),
    );
    for (const [key, command] of FORMAT_KEYS) {
      const when = whens.get(command);
      if (!when) continue;
      handles.push(
        host.contribute.keybinding({
          key,
          command,
          scope: { editContext: gates.deckContext },
          when: () => when(),
        }),
      );
    }
  }
  return {
    ids,
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
      ids.clear();
    },
  };
}
