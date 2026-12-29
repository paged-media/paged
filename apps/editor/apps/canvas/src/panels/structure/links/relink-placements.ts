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

// Relinking placements (the brief's 15.05; engine ADR 1308): one placement
// by default, every placement of a file only when asked, and either way
// ONE undo step — the first relink carries the picked file's bytes, each
// further one is amended into the same step. A refused write leaves every
// link as it was and says why. Before anything is written the page can be
// previewed with the new picture at the frame's existing crop: the engine
// applies the relink to a copy and draws the page (RequestPreview, engine
// ADR 1382), the document stays as it is.

import type {
  CanvasClient,
  ElementId,
  PageId,
  WorkerToMain,
} from "@paged-media/client";

import { bytesToBase64 } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import type { PickedFile } from "../../../document/shell-file-picker";
import { refusalOf } from "../../../commands/object/report";
import { LINKS } from "./messages";

/** The relink of `elementId` to `file`, its bytes left to the byte lane. */
function relinkOp(elementId: string, file: PickedFile, bytes: number[] = []) {
  return {
    op: "relinkImage" as const,
    args: { elementId, uri: `file:///${file.name}`, bytes },
  };
}

/** Relink `ids` (in order) to `file` as one undo step. Resolves null when
 *  the engine applied it, else the engine's words for the refusal; a
 *  refusal part-way undoes what the step had already done. */
export async function relinkPlacements(
  client: Pick<
    CanvasClient,
    "mutateWithBytes" | "amendWithBytes" | "withdrawStep"
  >,
  ids: readonly string[],
  file: PickedFile,
): Promise<string | null> {
  const [first, ...rest] = ids;
  if (first === undefined) return null;
  const reply = await client.mutateWithBytes(relinkOp(first, file), file.bytes);
  const refused = refusedWhy(reply);
  if (refused !== null) return refused;
  // An amend renumbers the step: the next one joins it by its new number.
  let seq = appliedSeqOf(reply);
  for (const id of rest) {
    const amended =
      seq === null
        ? null
        : await client.amendWithBytes(seq, relinkOp(id, file), file.bytes);
    const why = amended ? refusedWhy(amended) : t(LINKS.notOneStep);
    if (why !== null) {
      // The links stay as they were: the step is taken back whole, and
      // Redo does not offer the half of it.
      if (seq !== null) await client.withdrawStep(seq);
      return why;
    }
    seq = appliedSeqOf(amended!);
  }
  return null;
}

/** Why a relink was refused, in words: a frame that is gone (deleted
 *  while the review was open) is said as such. */
function refusedWhy(reply: WorkerToMain): string | null {
  if (
    reply.kind === "mutationFailed" &&
    reply.payload.error.kind === "notFound"
  )
    return t(LINKS.notFound);
  return refusalOf(reply);
}

function appliedSeqOf(reply: WorkerToMain): number | null {
  return reply.kind === "mutationApplied" ? reply.payload.appliedSeq : null;
}

/** What a relink preview shows: the page drawn with the new picture, or
 *  why there is no picture. */
export type RelinkPreview =
  | {
      readonly kind: "drawn";
      /** The PNG as a `data:` URL, for an `<img>`. */
      readonly src: string;
      readonly widthPx: number;
      readonly heightPx: number;
    }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "none" };

/** The page `pageId` as it would look with `elementId` relinked to
 *  `file`, drawn from a copy of the document. Nothing is written. */
export async function previewRelink(
  client: Pick<CanvasClient, "preview">,
  element: ElementId,
  pageId: PageId,
  file: PickedFile,
  widthPx: number,
): Promise<RelinkPreview> {
  const report = await client.preview({
    mutation: relinkOp(
      typeof element.id === "string" ? element.id : String(element.id),
      file,
      Array.from(file.bytes),
    ),
    items: [element],
    snapshot: { pageId, targetWidthPx: widthPx },
  });
  if (!report.applied) return { kind: "refused", reason: report.refused ?? "" };
  const shot = report.snapshot;
  if (!shot || shot.pngBytes.length === 0) return { kind: "none" };
  return {
    kind: "drawn",
    src: `data:image/png;base64,${bytesToBase64(Uint8Array.from(shot.pngBytes))}`,
    widthPx: shot.widthPx,
    heightPx: shot.heightPx,
  };
}
