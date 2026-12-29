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

// Place…: the picked bytes into a frame, by click, drag or drop (facts 3
// and 4, `./index.ts`).

import type { ImporterContribution, PagedEditor } from "@paged-media/shell";
import {
  awaitPlacementPoint,
  placementDestinationAt,
  scopeOf,
} from "@paged-media/shell";
import type { ElementId } from "@paged-media/client";
import { mutateAndSelect } from "@paged-media/tools";
import { pickFiles, type PickedFile } from "../../document/shell-file-picker";
import type { PlaceDropPayload } from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import {
  PLACE_IMAGE_MAX_PAGE_FRACTION,
  centeredBoundsOn,
  clientPointToDoc,
  currentPageTarget,
  pageContaining,
} from "./geometry";
import {
  type InsertOutcome,
  type InsertReport,
  REFUSED,
  blockedFor,
  outcomeOf,
  refusedTap,
} from "./guards";
import { rollBackFirstStep } from "./table";
import { askReplacePicture, type ReplacePictureFacts } from "./replace-picture";
import { STEP } from "../step-names";

/** Natural pixel size of picked image bytes, via `createImageBitmap`
 *  (the browser's decoder — no format sniffing of our own). */
async function naturalImageSize(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(
      new Blob([bytes.slice().buffer as ArrayBuffer], {
        type: mimeType || "application/octet-stream",
      }),
    );
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size.width > 0 && size.height > 0 ? size : null;
  } catch {
    // A picture the browser cannot decode has no size here: the caller
    // tries a PSD header, then reports that it cannot decode the file.
    return null;
  }
}

/** A Photoshop file's pixel size, read from its header — browsers decode
 *  neither PSD nor PSB, so `createImageBitmap` cannot size one. The
 *  header is `8BPS`, version, six reserved bytes, the channel count, then
 *  height and width as big-endian u32 at bytes 14 and 18. */
export function psdHeaderSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 26) return null;
  if (
    bytes[0] !== 0x38 ||
    bytes[1] !== 0x42 ||
    bytes[2] !== 0x50 ||
    bytes[3] !== 0x53
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Is `payload` a file to place without a picker (F-03): dropped at a
 *  point (ADR 258) or filling a page minted for it (ADR 262)? Anything
 *  else (a palette run passes none) is an ordinary Place. */
/** What the replace question names: the frame, the incoming and the
 *  current picture, the frame's size. */
async function replaceFacts(
  paged: PagedEditor,
  frame: ElementId,
  incoming: string,
): Promise<ReplacePictureFacts> {
  const [props, geometry, links] = await Promise.all([
    paged.client.elementProperties(frame).catch(() => null),
    paged.client.elementGeometry([frame]).catch(() => []),
    paged.client.collection("links").catch(() => []),
  ]);
  const bounds = geometry[0]?.bounds as
    readonly [number, number, number, number] | undefined;
  const link = (links as Array<{ hostSelfId?: string; uri?: string }>).find(
    (l) => l.hostSelfId === frame.id,
  );
  const uri = link?.uri ?? "";
  const current =
    /^[a-z]+:\/\//i.test(uri) || uri.startsWith("/")
      ? decodeURIComponent(uri.split(/[\\/]/).pop() ?? "") || null
      : null;
  return {
    frame: props?.name || t(M.thisFrame),
    incoming,
    current,
    // Bounds are [top, left, bottom, right].
    sizePt: bounds ? [bounds[3] - bounds[1], bounds[2] - bounds[0]] : null,
  };
}

export function isPlaceDropPayload(
  payload: unknown,
): payload is PlaceDropPayload {
  const p = payload as Partial<PlaceDropPayload> | null | undefined;
  if (
    !p ||
    !p.file ||
    typeof p.file.name !== "string" ||
    !(p.file.bytes instanceof Uint8Array)
  ) {
    return false;
  }
  const at =
    !!p.at && Number.isFinite(p.at.clientX) && Number.isFinite(p.at.clientY);
  const fill =
    !!p.fillPage &&
    typeof p.fillPage.pageId === "string" &&
    p.fillPage.widthPt > 0 &&
    p.fillPage.heightPt > 0;
  const centered =
    typeof p.centered?.pageId === "string" &&
    p.centered.center.every(Number.isFinite);
  // A frame to fill names itself fully, or the payload is not one.
  const into =
    p.into === undefined ||
    (typeof p.into?.kind === "string" && typeof p.into?.id === "string");
  return (at || fill || centered) && into;
}

/** Smallest frame (pt) a place drag draws; a smaller box is a click. */
const PLACE_MIN_DRAG_PT = 4;

/** The box a place DRAG draws for an image of `size`: the largest box of
 *  the image's proportions inside the dragged one, anchored at the press
 *  (it grows the way the drag went). Document space; `null` when too
 *  small to be meant. */
export function placeDragBox(
  from: [number, number],
  to: [number, number],
  size: { width: number; height: number },
): { left: number; top: number; w: number; h: number } | null {
  const scale = Math.min(
    Math.abs(to[0] - from[0]) / size.width,
    Math.abs(to[1] - from[1]) / size.height,
  );
  const w = size.width * scale;
  const h = size.height * scale;
  if (!(w >= PLACE_MIN_DRAG_PT && h >= PLACE_MIN_DRAG_PT)) return null;
  return {
    left: to[0] >= from[0] ? from[0] : from[0] - w,
    top: to[1] >= from[1] ? from[1] : from[1] - h,
    w,
    h,
  };
}

/** The selection when it is exactly one EMPTY graphic frame — where a
 *  Place puts the picture instead of asking for a point (ED-6). A locked
 *  one is not filled, as a drop on it is not: the pointer says where. */
async function selectedEmptyFrame(
  paged: PagedEditor,
): Promise<ElementId | null> {
  const selected = paged.selection.elementSelection;
  if (selected.length !== 1) return null;
  const [id] = selected;
  if (id.kind !== "rectangle" && id.kind !== "oval" && id.kind !== "polygon") {
    return null;
  }
  try {
    const [geometries, explained] = await Promise.all([
      paged.client.elementGeometry([id]),
      paged.client.explain(id, { aspect: "overview" }).catch(() => null),
    ]);
    const geometry = geometries[0];
    if (explained?.lock.locked) return null;
    return geometry && !geometry.hasImage ? id : null;
  } catch {
    // An item whose geometry cannot be read is not taken as an empty frame:
    // the image is placed on its own.
    return null;
  }
}

/**
 * File ▸ Place… — pick an image, ask WHERE with the pointer, then mint
 * an aspect-fit frame with its top-left at the clicked point
 * (≤ `PLACE_IMAGE_MAX_PAGE_FRACTION` of the page, never upscaled past
 * natural size at 1 px = 1 pt) and fill it with the picked bytes
 * through `replaceImageBytes` (the inline-bytes lane — `placeImage(uri)`
 * has no resolver door here). One batch, one undo step (fact 3).
 *
 * THE LOADED CURSOR (Direct Layout 09.25). The picker takes several
 * files; they are placed one per click, in order. While armed, the
 * control bar and the drop's ghost label name the file and where a click
 * would put it, named as the pointer moves: an empty frame is filled, a
 * frame that holds a picture says Replace and asks first (the bar's New
 * frame is the other explicit answer), elsewhere a new frame. Escape
 * puts the rest down and changes nothing: the tool, the selection and
 * the artwork stay as they were.
 *
 * CLICK-TO-PLACE. Every place used to land CENTRED on the current page,
 * so placing four images built a pile of four and the user dragged
 * three of them off it. After the picker returns, the pointer arms
 * (copy cursor) and the next click decides the position; Escape
 * cancels and places NOTHING, because a place that landed anyway after
 * a cancel is worse than one that always centred.
 *
 * DRAG-TO-SIZE and PLACE-INTO (ED-6). A drag with the armed cursor draws
 * the frame — the image's proportions inside the dragged box, previewed
 * while dragging — instead of the press alone deciding a natural-size
 * frame. And with exactly one empty graphic frame selected there is
 * nothing to ask: the picture goes into that frame.
 *
 * FORMATS THE BROWSER CANNOT DECODE (IMG-2). A PSD sized through the
 * browser's decoder failed, so Place stopped with a message in a panel
 * nobody had open. Now a file an importer claims (paged.image claims
 * .psd / .psb) is sized from its header, the frame is minted and selected
 * as for any image, and the bytes go to that importer with the frame as
 * their target. Errors reach the user:
 * the host's report opens the Problems panel.
 *
 * A click that misses every page still places — page-local bounds may
 * sit outside the page rect, which is the pasteboard, and putting an
 * image on the pasteboard while you decide is ordinary DTP practice.
 */
export async function placeImage(
  paged: PagedEditor,
  report: InsertReport,
  dropped?: PlaceDropPayload,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Place image")) return REFUSED;
  // A file dropped on the canvas (UX audit F-03, ADR 258) is placed where
  // it was dropped: no picker, no second click.
  if (dropped) {
    const outcome = await placeFile(paged, report, dropped.file, [], dropped);
    return outcome === CANCELLED ? REFUSED : outcome;
  }
  const files = await pickFiles({
    accept: ["image/*", ".psd", ".psb"],
    multiple: true,
  });
  // THE LOADED CURSOR (Direct Layout 09.25): the files are placed one per
  // click, in the order picked; the bar and the cursor name the next and
  // where it would go. Escape puts down the rest, placing nothing more.
  let last: InsertOutcome = REFUSED; // a cancelled picker: no report.
  for (let i = 0; i < files.length; i++) {
    const outcome = await placeFile(paged, report, files[i]!, files.slice(i));
    if (outcome === CANCELLED) break;
    if (outcome.applied) last = outcome;
  }
  return last;
}

/** A placement the user cancelled (Escape, a right click, Cancel in the
 *  replace question): nothing more of the load is placed. */
const CANCELLED = Symbol("cancelled");

/** Place one file: dropped (`dropped`), or held in the loaded cursor with
 *  `loaded` (itself first). */
async function placeFile(
  paged: PagedEditor,
  report: InsertReport,
  file: PickedFile,
  loaded: readonly PickedFile[],
  dropped?: PlaceDropPayload,
): Promise<InsertOutcome | typeof CANCELLED> {
  // The browser decodes PNG, JPEG and the like itself. What it cannot
  // decode, an importer may: its size then comes from the file's header.
  let size = await naturalImageSize(file.bytes, file.mimeType);
  let importer: ImporterContribution | null = null;
  if (!size) {
    const psd = psdHeaderSize(file.bytes);
    if (psd) {
      importer = paged.registries.importers.resolve(file.name, file.mimeType);
      if (!importer) {
        report("error", t(M.psdNoPlugin, { name: file.name }));
        return REFUSED;
      }
      size = psd;
    }
  }
  if (!size) {
    report("error", t(M.cannotDecode, { name: file.name }));
    return REFUSED;
  }

  /** Put the file into `frame`, in the place of what it holds when
   *  `replaces`. False when that refused. */
  const fill = async (frame: ElementId, replaces = false): Promise<boolean> => {
    if (importer) {
      try {
        await importer.import({
          name: file.name,
          bytes: file.bytes,
          mimeType: file.mimeType,
          intent: replaces ? "replace" : "place",
          target: frame,
        });
        return true;
      } catch (err) {
        report(
          "error",
          t(M.importerFailed, {
            importer: importer.title,
            name: file.name,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        return false;
      }
    }
    const reply = await mutateAndSelect(
      paged,
      {
        op: "replaceImageBytes",
        args: {
          elementId: frame.id as string,
          bytes: Array.from(file.bytes),
        },
      },
      "placeImage",
      refusedTap(report, "Place image"),
    );
    return outcomeOf(reply).applied;
  };

  /** Mint a frame on `pageId` at `bounds` holding the file, selected. A
   *  picture the engine decodes is ONE batch, one undo step (09.25): the
   *  frame, then its bytes through the batch handle. An importer's file
   *  goes to the importer once the frame is minted and selected, and a
   *  refusal there rolls the frame back. */
  const mint = async (
    pageId: string,
    bounds: [number, number, number, number],
  ): Promise<InsertOutcome> => {
    if (!importer) {
      const reply = await mutateAndSelect(
        paged,
        {
          op: "batch",
          args: {
            ops: [
              { op: "insertFrame", args: { pageId, bounds } },
              { op: "bindCreated", args: { handle: "frame" } },
              {
                op: "replaceImageBytes",
                args: { elementId: "$h:frame", bytes: Array.from(file.bytes) },
              },
            ],
            label: t(STEP.placePicture),
          },
        },
        "placeImage",
        refusedTap(report, "Place image"),
      );
      return outcomeOf(reply);
    }
    const reply = await mutateAndSelect(
      paged,
      { op: "insertFrame", args: { pageId, bounds } },
      "placeImage(frame)",
      refusedTap(report, "Place image"),
    );
    const frame = outcomeOf(reply);
    if (!frame.applied || !frame.createdId) return REFUSED;
    if (!(await fill(frame.createdId))) {
      if (reply?.kind === "mutationApplied")
        await rollBackFirstStep(paged, reply.payload.appliedSeq);
      return REFUSED;
    }
    return frame;
  };

  /** Fill `frame`, selected afterwards as a minted one is. */
  const fillSelected = async (
    frame: ElementId,
    replaces: boolean,
  ): Promise<InsertOutcome> => {
    const ids = await paged.client.setElementSelection([frame], "replace");
    paged.selection.setElementSelection(ids);
    paged.selection.setElementGeometry(await paged.client.elementGeometry(ids));
    return (await fill(frame, replaces))
      ? { applied: true, createdId: frame }
      : REFUSED;
  };

  // A picture opened with nothing open (F-03, ADR 262) fills the page
  // minted for it, edge to edge.
  if (dropped?.fillPage) {
    const { pageId, widthPt, heightPt } = dropped.fillPage;
    return mint(pageId, [0, 0, heightPt, widthPt]);
  }

  // Where the picture goes when no new frame is minted. A DROP decides by
  // the frame UNDER THE POINTER (editor ADR 1205): the drop zone resolved
  // it and said so before the drop ("Place photo.png in this frame"); a
  // drop that names no frame mints one where it landed, whatever is
  // selected. File ▸ Place, with no pointer to go by, fills the selected
  // empty frame (ED-6).
  let into: ElementId | null = dropped
    ? ((dropped.into as ElementId | undefined) ?? null)
    : await selectedEmptyFrame(paged);
  // A picture dropped on a frame that holds one asks first (Direct Layout
  // 13.09): replace it, place a new frame where it was dropped, or nothing.
  if (into && dropped?.replaces) {
    const answer = await askReplacePicture(
      scopeOf(paged),
      await replaceFacts(paged, into, file.name),
    );
    if (answer === "cancel") return CANCELLED;
    if (answer === "new-frame") into = null;
  }
  if (into) {
    // The frame that takes the picture is the selection afterwards, as
    // a minted one is.
    if (dropped) return fillSelected(into, dropped.replaces === true);
    return (await fill(into)) ? { applied: true, createdId: into } : REFUSED;
  }

  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const maxW = target.rect.w * PLACE_IMAGE_MAX_PAGE_FRACTION;
  const maxH = target.rect.h * PLACE_IMAGE_MAX_PAGE_FRACTION;
  const scale = Math.min(1, maxW / size.width, maxH / size.height);
  const w = size.width * scale;
  const h = size.height * scale;
  const natural = size;

  if (dropped?.centered) {
    const { pageId, center } = dropped.centered;
    const [x, y] = center;
    return mint(pageId, [y - h / 2, x - w / 2, y + h / 2, x + w / 2]);
  }

  // Ask where — unless the drop already said. Cancelling is an ordinary
  // answer — no report, exactly like cancelling the picker above. A drag
  // previews the frame it draws.
  const point = dropped?.at
    ? { clientX: dropped.at.clientX, clientY: dropped.at.clientY }
    : await awaitPlacementPoint(scopeOf(paged), {
        // What the loaded cursor holds, and the editor to name where the
        // next file would go as the pointer moves (09.25).
        files: loaded.map((f) => ({ name: f.name, type: f.mimeType })),
        editor: paged,
        onDrag: (from, to) => {
          const a = to
            ? clientPointToDoc(paged, from.clientX, from.clientY)
            : null;
          const b = to ? clientPointToDoc(paged, to.clientX, to.clientY) : null;
          const box = a && b ? placeDragBox(a, b, natural) : null;
          const page = a
            ? (pageContaining(paged, a[0], a[1]) ?? target)
            : target;
          paged.overlaySignals.setToolPreview(
            box
              ? {
                  pageId: page.pageId,
                  rect: [
                    box.top - page.rect.y,
                    box.left - page.rect.x,
                    box.top - page.rect.y + box.h,
                    box.left - page.rect.x + box.w,
                  ],
                }
              : null,
          );
        },
      });
  if (!point) return CANCELLED;

  // A click goes where the cursor said (09.25): into the empty frame under
  // it, or, over a frame that holds a picture, Replace, asked first unless
  // the bar's New frame already answered. A drawn box is always a new
  // frame of its own.
  if (!dropped && !point.to && !point.newFrame) {
    const { destination } = await placementDestinationAt(
      paged,
      [{ name: file.name, type: file.mimeType }],
      point,
    ).catch(() => ({ destination: null }));
    const frame = destination?.intent.frame as ElementId | undefined;
    if (frame && destination?.intent.intent === "place-in-frame")
      return fillSelected(frame, false);
    if (frame && destination?.intent.intent === "replace-frame-content") {
      const answer = await askReplacePicture(
        scopeOf(paged),
        await replaceFacts(paged, frame, file.name),
      );
      if (answer === "cancel") return CANCELLED;
      if (answer === "replace") return fillSelected(frame, true);
    }
  }

  const doc = clientPointToDoc(paged, point.clientX, point.clientY);
  const dragEnd = point.to
    ? clientPointToDoc(paged, point.to.clientX, point.to.clientY)
    : null;
  let landing = target;
  let bounds: [number, number, number, number];
  if (doc) {
    // Land on whichever page contains the click, so placing onto page 3
    // while page 1 is "current" does what it looks like it does.
    const hit = pageContaining(paged, doc[0], doc[1]);
    if (hit) landing = hit;
    const box = dragEnd ? placeDragBox(doc, dragEnd, natural) : null;
    if (box) {
      const left = box.left - landing.rect.x;
      const top = box.top - landing.rect.y;
      bounds = [top, left, top + box.h, left + box.w];
    } else {
      const left = doc[0] - landing.rect.x;
      const top = doc[1] - landing.rect.y;
      bounds = [top, left, top + h, left + w];
    }
  } else {
    // No viewport to measure against (the canvas is unmounted, or the
    // camera has no scale). Falling back to centring is right here: the
    // user asked to place and a refusal would discard the file they
    // already chose.
    bounds = centeredBoundsOn(landing.rect, w, h);
  }
  return mint(landing.pageId, bounds);
}
