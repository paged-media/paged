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

// DL-R09's facts (the Direct Layout brief, §06): what a press document IS,
// read from the engine, apart from how the editor shows it. Two readings
// that are equal hold the same pagination, line breaks, frame bounds and
// swatch values, and produce the same output bytes.
//
// `pressFacts` is one self-contained function: the DOM test calls it on
// the client it mounted the shell over, the browser spec runs its source
// in the page. So it names nothing outside its own body but types.
//
// What is compared, and why bytes are: the engine's PDF, IDML and .paged
// writers are deterministic by design (no clock, ids from the content;
// `paged-export-pdf`'s crate docs), so equal documents give equal bytes
// and there is no variable metadata to leave out. The page picture is the
// CPU renderer's at a fixed pixel width, never the screen's.

import type { CanvasClient } from "@paged-media/client";

export interface PressFacts {
  /** Every page: id, and its place in the document. */
  pages: string[];
  /** Every story's composed lines: where each one sits and breaks. */
  lines: Record<string, string[]>;
  /** The stories with text past their last frame. */
  overset: string[];
  /** Every frame's bounds and transform. */
  frames: Record<string, string>;
  /** Every swatch as written: model, space and channel values. */
  swatches: Record<string, string>;
  /** The document's revision as the editor counts it: no presentation
   *  change writes one. */
  revision: number | null;
  /** SHA-256 of what leaves the editor. */
  output: {
    pdf17: string;
    pdfx4: string;
    idml: string;
    paged: string;
    svg: string;
  };
}

/** The press profile the PDF/X-4 output names (demos/assets/demo-cmyk.icc,
 *  a naive ink model without a copyright). */
export const PRESS_PROFILE = "Press CMYK";

/** Read the facts through `client`; `pdfPages` narrows the PDFs of a long
 *  document (0-based, inclusive), absent: all pages. */
export async function pressFacts(
  client: CanvasClient,
  options: { profile: string; pdfPages?: readonly [number, number] },
): Promise<PressFacts> {
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  const sha = async (data: Uint8Array | string) => {
    const bytes =
      typeof data === "string" ? new TextEncoder().encode(data) : data.slice();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return (
      [...hash].map((b) => b.toString(16).padStart(2, "0")).join("") +
      ` (${bytes.length} bytes)`
    );
  };
  const pages = (await client.collection("pages")) as Array<{
    selfId?: string;
    id?: string;
  }>;
  const pageIds = pages.map((p) => String(p.selfId ?? p.id));
  const stories = (await client.collection("stories")) as Array<{
    selfId?: string;
    id?: string;
  }>;
  const lines: PressFacts["lines"] = {};
  const overset: string[] = [];
  for (const s of stories) {
    const story = String(s.selfId ?? s.id);
    const report = await client.lineEvidence({ story });
    if (report.overset) overset.push(story);
    lines[story] = report.lines.map((l) =>
      [
        l.pageId,
        l.frameId ?? "",
        `${l.paragraph}.${l.line}`,
        `${l.start}-${l.end}`,
        round(l.baseline),
        round(l.left),
        round(l.right),
        l.breakKind,
      ].join(" "),
    );
  }
  const ids: Array<{ kind: string; id: unknown }> = [];
  const walk = (nodes: readonly unknown[]) => {
    for (const n of nodes as ReadonlyArray<{
      id?: { kind: string; id: unknown } | null;
      children?: unknown[];
    }>) {
      if (n.id) ids.push(n.id);
      walk(n.children ?? []);
    }
  };
  walk(await client.sceneTree());
  const frames: PressFacts["frames"] = {};
  for (const g of await client.elementGeometry(ids as never)) {
    const id = g.id as { kind: string; id: unknown };
    frames[`${id.kind}:${String(id.id)}`] = JSON.stringify([
      (g as { pageId?: unknown }).pageId ?? null,
      g.bounds.map(round),
      (g.itemTransform ?? []).map(round),
    ]);
  }
  const swatches: PressFacts["swatches"] = {};
  for (const s of (await client.collection("swatches")) as Array<{
    selfId: string;
  }>) {
    const p = await client.colorPreview(s.selfId);
    swatches[s.selfId] = JSON.stringify(
      p && [p.name, p.model, p.space ?? null, p.value ?? null, p.cmyk],
    );
  }
  const range = options.pdfPages
    ? { pageFrom: options.pdfPages[0], pageTo: options.pdfPages[1] }
    : {};
  const pdf = async (standard: string, extra: object) =>
    sha(
      (await client.exportPdf({ standard, ...range, ...extra } as never)).bytes,
    );
  return {
    pages: pageIds,
    lines,
    overset,
    frames,
    swatches,
    revision: client.documentRevision?.revision ?? null,
    output: {
      pdf17: await pdf("pdf17", {}),
      pdfx4: await pdf("pdfx4", { outputIntentProfile: options.profile }),
      idml: await sha((await client.exportIdml()).bytes),
      paged: await sha(await client.exportPaged()),
      svg: await sha((await client.exportSvg(pageIds[0] as never)).svg),
    },
  };
}
