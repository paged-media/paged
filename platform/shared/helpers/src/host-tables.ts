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

// The engine's PDF export profiles, page sizes and image formats (engine
// ADRs 1531, 1534):
// `host-tables.json` is written by `paged-host-api`, whose test holds it to
// the engine's own tables. What a dialog offers under a name is what the
// command line, a script and a job get under it.

import tables from "./host-tables.json" with { type: "json" };

/** One of the engine's PDF export profiles. */
export interface PdfProfile {
  /** Its name on every surface (`--profile print-coated`). */
  readonly name: string;
  /** What it is for, in English. */
  readonly description: string;
  /** What it sets, as the engine's PDF message spells it. */
  readonly options: Readonly<Record<string, unknown>>;
}

export const PDF_PROFILES: readonly PdfProfile[] = tables.pdfProfiles;

/** Every option a PDF profile file may set, as the file spells it. */
export const PDF_OPTION_NAMES: readonly string[] = tables.pdfOptions;

/** A page size of the engine's table, upright, in points. */
export interface PageSize {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export const PAGE_SIZES: readonly PageSize[] = tables.pageSizes;

/** The width and height of the page size `name` (`a4`, `letter`), upright. */
export function pageSize(name: string): [number, number] {
  const size = PAGE_SIZES.find((s) => s.name === name);
  if (!size) throw new Error(`no page size ${name}`);
  return [size.width, size.height];
}

/** A format an image of a page is written in, on every surface (engine ADR
 *  1534). */
export interface ImageFormat {
  /** Its name (`paged render --format jpeg`). */
  readonly name: string;
  /** Its name in a menu. */
  readonly label: string;
  /** The extension its files are written with. */
  readonly extension: string;
  readonly mime: string;
  /** What nothing covers can stay transparent. */
  readonly alpha: boolean;
  /** Drawn as vectors: no resolution. */
  readonly vector: boolean;
}

export const IMAGE_FORMATS: readonly ImageFormat[] = tables.imageFormats;

/** Below this a placed picture is too coarse to print, in pixels per inch.
 *  For the words of a check: whether a picture is below it is the engine's
 *  answer (`LinkSummary.belowPpi`, engine ADR 1533). */
export const LOW_PPI: number = tables.lowPpi;
