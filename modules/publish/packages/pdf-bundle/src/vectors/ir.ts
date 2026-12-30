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

// Place as vectors (publish ADR 658) — the TypeScript twin of the Rust
// crate's `vectors::ir::PdfInfo`, `snippet::{PlaceRequest, PlaceResult}` and
// `command::{PlaceArgs, PlacedFrame, Planned}`: the JSON the reader wasm
// answers and takes. The two sides move together.

import type { LossEntry } from "@paged-media/plugin-api";

/** One page's size in points (its crop box). */
export interface PageInfo {
  width_pt: number;
  height_pt: number;
}

/** What an Illustrator file is, as far as the reader can tell. */
export interface AiInfo {
  pdf_compatible: boolean;
  /** Illustrator's own data is present; it is never parsed. */
  has_private_data: boolean;
  creator?: string;
}

/** What a file is: its pages, and for an `.ai` how it reads. */
export interface PdfInfo {
  format: "pdf" | "ai";
  pages: PageInfo[];
  ai?: AiInfo;
}

/** The request `pdf_place_wasm` takes. */
export interface PlaceRequest {
  /** 0-based page. */
  page: number;
  page_box?: "crop" | "media" | "trim" | "bleed" | "art";
  /** Page-box points (top-left, y down) → target page coordinates. */
  placement: [number, number, number, number, number, number];
  /** Font families the document does not have: their text lands as
   *  outlines. */
  missing_fonts?: string[];
  text?: "frames" | "outlines";
  group?: boolean;
  name?: string;
  /** Clip what lands to this outline (target page coordinates). */
  clip?: [number, number][];
  sample_ppi?: number;
}

/** What `media.paged.pdf.placeVectors` says of the page and its place. */
export interface PlaceArgs {
  name: string;
  /** 1-based page of the file. */
  page: number;
  /** Percent; absent = 100, shrunk to fit a page it would overhang. */
  scale?: number;
  /** Top-left on the target page, pt; absent = centred. */
  x?: number;
  y?: number;
  text?: "frames" | "outlines";
  /** Which of the page's boxes is placed (absent = its crop box, as a
   *  viewer shows it). */
  pageBox?: PlaceRequest["page_box"];
}

/** A frame that shows a page of a file, as the document has it. */
export interface PlacedFrame {
  /** `[top, left, bottom, right]` in the frame's own space. */
  bounds: readonly [number, number, number, number];
  /** The frame's space → the page's. */
  itemTransform?: readonly number[] | null;
  /** The file's page → the frame's space; none: stretched over it. */
  imageTransform?: readonly number[] | null;
  /** The page of the file it shows, from 1. */
  page?: number;
  text?: PlaceRequest["text"];
}

/** What a file is, and the request that places a page of it. */
export interface Planned {
  info: PdfInfo;
  request: PlaceRequest;
}

/** How many of each kind a placement made. */
export interface PlaceCounts {
  paths: number;
  images: number;
  groups: number;
  clip_groups: number;
  text_frames: number;
  opacity_masks: number;
  gradients: number;
  /** Paths filled with a native gradient mesh (a PDF mesh shading). */
  meshes: number;
  colors: number;
}

/** What `pdf_place_wasm` answers. */
export interface PlaceResult {
  /** The engine snippet (`pasteElements`' `snippet`). */
  snippet: string;
  width_pt: number;
  height_pt: number;
  /** `[top, left, bottom, right]`, target page coordinates. */
  bounds: [number, number, number, number];
  counts: PlaceCounts;
  /** The font families the placed text is set in. */
  fonts: string[];
  losses: LossEntry[];
}

/** A refusal the reader throws: `"<code>: <message>"`. */
export interface ReadRefusal {
  code:
    | "notPdf"
    | "aiWithoutPdf"
    | "unreadable"
    | "noSuchPage"
    | "empty"
    | "invalidRequest"
    | string;
  message: string;
}

/** Split a reader error (`"<code>: <message>"`) into its parts. */
export function refusalOf(err: unknown): ReadRefusal {
  const text = err instanceof Error ? err.message : String(err);
  const m = /^([A-Za-z]+): (.*)$/s.exec(text);
  const [code, message] = m ? [m[1]!, m[2]!] : ["unreadable", text];
  return { code, message };
}
