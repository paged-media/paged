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

// The Links browser's model (the brief's 15.05): a placement is one frame
// that shows a picture; a file is what one or more placements link to. The
// two are kept apart, so a relink names the placement it changes and the
// Files view counts what shares a source. PURE: rows in, rows out.

import type { LinkSummary } from "@paged-media/client";

/** How a placement's link stands, as the engine's build drew it. */
export type LinkState = "linked" | "embedded" | "missing" | "undecoded";

/** One placement: a frame showing a picture. */
export interface Placement {
  /** The frame (`LinkSummary.hostSelfId`). */
  readonly id: string;
  /** The frame's kind as an element id names it (`rectangle`). */
  readonly kind: string;
  readonly uri: string;
  /** The file it links to, as the Files view groups it. */
  readonly fileKey: string;
  /** The file's name; null for a picture whose bytes have no file
   *  (`inline:`), which is named by its frame. */
  readonly fileName: string | null;
  readonly state: LinkState;
  /** Its effective resolution at the placed size, and where the number
   *  comes from: the file's own record, or the placed scale. */
  readonly ppi: {
    readonly value: number;
    readonly from: "file" | "scale";
  } | null;
  readonly colorspace: string | null;
  /** How the pixels sit in the frame (the crop), as the engine reports. */
  readonly transform: readonly number[] | null;
}

/** One file and the placements that show it, in document order. */
export interface LinkedFile {
  readonly key: string;
  readonly name: string | null;
  readonly placements: readonly Placement[];
  /** The worst state among its placements. */
  readonly state: LinkState;
}

const RANK: Record<LinkState, number> = {
  missing: 0,
  undecoded: 1,
  linked: 2,
  embedded: 3,
};

/** The effective resolution of a placed picture: the file's own record
 *  (`<Image EffectivePpi>`), else the scale it is placed at, read off the
 *  transform that maps its pixels into the frame (one pixel spans
 *  `hypot(a, b)` pt across, `hypot(c, d)` down; 72 pt to the inch). The
 *  coarser axis counts. Null when neither is known. */
export function effectivePpi(
  link: Pick<LinkSummary, "effectivePpi" | "imageTransform">,
): Placement["ppi"] {
  if (link.effectivePpi != null && Number.isFinite(link.effectivePpi))
    return { value: link.effectivePpi, from: "file" };
  const m = link.imageTransform;
  if (!m) return null;
  const across = Math.hypot(m[0], m[1]);
  const down = Math.hypot(m[2], m[3]);
  const step = Math.max(across, down);
  if (!(step > 0) || !Number.isFinite(step)) return null;
  return { value: 72 / step, from: "scale" };
}

/** A resolution as it is read: whole numbers, a tenth below 10. */
export function ppiNumber(value: number): number {
  return value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
}

/** The last segment of a link's address: its file name. */
export function fileNameOf(uri: string): string {
  const path = uri.split(/[?#]/)[0] ?? uri;
  const last = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** The placements of the document's links. */
export function placementsOf(links: readonly LinkSummary[]): Placement[] {
  return links.map((l) => {
    const inline = l.uri.startsWith("inline:");
    const state: LinkState =
      l.status === "missing"
        ? "missing"
        : l.status === "undecoded"
          ? "undecoded"
          : l.embedded
            ? "embedded"
            : "linked";
    return {
      id: l.hostSelfId,
      kind: l.hostKind.toLowerCase(),
      uri: l.uri,
      fileKey: inline ? l.uri : l.uri.toLowerCase(),
      fileName: inline ? null : fileNameOf(l.uri),
      state,
      ppi: effectivePpi(l),
      colorspace: l.colorspace ?? null,
      transform: l.imageTransform ? [...l.imageTransform] : null,
    };
  });
}

/** The files the placements link to, in the order each first appears. */
export function filesOf(placements: readonly Placement[]): LinkedFile[] {
  const byKey = new Map<string, Placement[]>();
  for (const p of placements) {
    const list = byKey.get(p.fileKey);
    if (list) list.push(p);
    else byKey.set(p.fileKey, [p]);
  }
  return [...byKey.entries()].map(([key, list]) => ({
    key,
    name: list[0]!.fileName,
    placements: list,
    state: list.reduce<LinkState>(
      (worst, p) => (RANK[p.state] < RANK[worst] ? p.state : worst),
      list[0]!.state,
    ),
  }));
}

/** What a placement needs attention for, against `targetPpi`. A
 *  resolution that is not known is not an issue: nothing measured it. */
export type PlacementIssue = "missing" | "undecoded" | "lowRes";

export function issuesOf(p: Placement, targetPpi: number): PlacementIssue[] {
  const out: PlacementIssue[] = [];
  if (p.state === "missing") out.push("missing");
  if (p.state === "undecoded") out.push("undecoded");
  if (p.ppi !== null && p.ppi.value < targetPpi) out.push("lowRes");
  return out;
}

/** Whether a placement matches a search: its file's name or address, its
 *  frame's name, or its page ("7", "p. 7"). */
export function matchesSearch(
  query: string,
  p: Placement,
  frameName: string | null,
  folio: string | null,
): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  const page = folio?.toLowerCase() ?? null;
  const bare = q.replace(/^(p\.?|page|seite|s\.)\s*/, "");
  if (page !== null && (page === q || page === bare)) return true;
  return [p.fileName ?? "", p.uri, frameName ?? ""].some((s) =>
    s.toLowerCase().includes(q),
  );
}
