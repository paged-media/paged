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

// DIRECT LAYOUT 08.11 — Convert placed PDF to vectors applies to one
// selected frame that holds a placed PDF or Illustrator file, and its menu
// row says why when it does not (extensions ADR 348, amendment 5). The
// selection's kinds answer at once; whether the frame's picture is a PDF
// is the document's to say, so it is read when the selection changes and
// kept here, and the row reads what was kept. Until the read lands the
// row is offered, and the command's own check refuses with its reason;
// when it lands the host is told, so the menus ask again (the PDF menu
// leaves the bar for a frame without a placed PDF). The file's header
// decides, as the converter's own reading does.
//
// The frame is a frame of one document: a copy of it open beside it has the
// same id and may hold another picture. What is kept names the document,
// and is read again when another comes on screen.

import type {
  BundleHost,
  CommandApplicability,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";
import { hostHere } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

const WHY = defineMessages("publish.pdfConvert", {
  selectOne: "Select one placed PDF or Illustrator frame.",
  notPlaced: "The selection is not a placed PDF or Illustrator file.",
});

const HERE: CommandApplicability = { state: "here" };
/** The frames a picture is placed in. */
const FRAMES: readonly string[] = ["rectangle", "oval", "polygon"];

/** What the kinds alone say: null when only the document can tell. */
function byKind(ids: readonly ElementId[]): CommandApplicability | null {
  if (ids.length !== 1) return { state: "disabled", reason: t(WHY.selectOne) };
  return FRAMES.includes(ids[0]!.kind)
    ? null
    : { state: "disabled", reason: t(WHY.notPlaced) };
}

/** Whether `bytes` are a PDF (an Illustrator file with PDF content is):
 *  its header, within the first kilobyte as readers allow. */
function isPdf(bytes: Uint8Array): boolean {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return head.includes("%PDF-");
}

/** What the document says of one selected frame: the frame and the
 *  placed file the command converts (place.ts reads the same). */
async function byDocument(
  host: BundleHost,
  id: ElementId,
): Promise<CommandApplicability> {
  const notPlaced: CommandApplicability = {
    state: "disabled",
    reason: t(WHY.notPlaced),
  };
  const [geo] = await host.document.elementGeometry([id]).catch(() => []);
  if (!geo || geo.hasImage === false || !geo.pageId) return notPlaced;
  const frame = typeof geo.id.id === "string" ? geo.id.id : null;
  if (!frame) return notPlaced;
  const asset = await host.assets.getPlacedImage(frame).catch(() => null);
  return asset && isPdf(asset.bytes) ? HERE : notPlaced;
}

/** The command's eligibility, kept for the selection the host has now. */
export function convertEligibility(host: BundleHost): {
  applicability(): CommandApplicability;
  /** Fires when a read lands: the answer for the selection changed. */
  onDidChange(listener: () => void): Disposable;
  dispose(): void;
} {
  const keyOf = (ids: readonly ElementId[]) =>
    [
      host.document.activeId?.() ?? "",
      ...ids.map((id) => `${id.kind}:${String(id.id)}`),
    ].join(",");
  let kept: { key: string; verdict: CommandApplicability } | null = null;
  // The selection the last change named: the change carries it, and the
  // host's `get()` may not hold it yet while the change is told.
  let latest = "";
  const listeners = new Set<() => void>();
  const read = async (ids: readonly ElementId[]) => {
    const key = keyOf(ids);
    latest = key;
    if (byKind(ids)) return;
    const verdict = await byDocument(hostHere(host), ids[0]!);
    if (latest !== key) return;
    kept = { key, verdict };
    for (const l of [...listeners]) l();
  };
  // A read that fails keeps nothing: the command's own check decides.
  const reread = (ids: readonly ElementId[]) => void read(ids).catch(() => {});
  const sub = host.selection.onDidChange((ids) => reread(ids));
  const opened = host.document.onDidOpen(() => reread(host.selection.get()));
  reread(host.selection.get());
  return {
    applicability() {
      const ids = host.selection.get();
      const quick = byKind(ids);
      if (quick) return quick;
      return kept?.key === keyOf(ids) ? kept.verdict : HERE;
    },
    onDidChange(listener) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    dispose: () => {
      listeners.clear();
      sub.dispose();
      opened.dispose();
    },
  };
}
