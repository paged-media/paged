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

// THE REFERENCE DOCUMENTS of the Direct Layout journeys (plan W0.4):
// "Fieldwork · Issue 04" and its companion "Cover studies", the engine's
// generated samples `fieldwork-issue-04` and `cover-studies` (CI emits
// them with every other generated fixture; locally `paged-gen emit
// --sample <name>` does). The facts below are the ones the samples' own
// test in paged-gen holds; a spec reads them from here instead of
// repeating numbers.
//
// `open` loads a document the way a person does: File ▸ Open… and the
// file chooser.

import { expect, type Locator } from "@playwright/test";

import { generatedFixture } from "../e2e/harness/fixtures";
import * as menus from "./menus";
import { scopeOf, type Target } from "./scope";

/** Page-local points: x, y, width, height from the page's top left. */
export type Box = readonly [number, number, number, number];

/** "Fieldwork · Issue 04": 96 facing A4 pages. */
export const FIELDWORK = {
  fixture: "fieldwork-issue-04",
  file: "fieldwork-issue-04.idml",
  title: "Fieldwork · Issue 04",
  pageCount: 96,
  /** Masters, as the Pages panel names them. */
  masters: ["A-Standard", "B-Feature"],
  /** Layers, top first (as the Layers panel lists them); the locked two
   *  cannot be picked on the canvas. */
  layers: ["Folio", "Type", "Artwork", "Background"],
  lockedLayers: ["Folio", "Background"],
  /** pp. 1–4 are numbered i–iv; the features count on from 5. */
  folio: (page: number) =>
    page <= 4 ? ["i", "ii", "iii", "iv"][page - 1] : String(page),
  headline: {
    text: "The shape of paper",
    page: 6,
    frame: "Headline",
    layer: "Type",
    box: [57, 77, 490.276, 350] as Box,
    /** The style's leading and the headline's own (the one preserved
     *  override of the style-impact review). */
    styleLeadingPt: 112,
    localLeadingPt: 106,
  },
  featureTitle: { style: "Feature title", uses: 12, pages: 8 },
  /** p6's other named items under the headline's column. */
  foldDetail: { name: "Red fold detail", layer: "Artwork", page: 6 },
  paperTexture: { name: "Paper texture", layer: "Background", page: 6 },
  picture: {
    frame: "Paper fold",
    link: "paper-fold.tif",
    page: 7,
    box: [48, 57, 432, 288] as Box,
  },
  table: { name: "Paper weights", page: 8, b3: "115 gsm" },
  /** The feature's story runs through these pages and ends overset in
   *  the last one's frame. */
  thread: { pages: [6, 7, 9], finalFrame: "Final frame" },
} as const;

/** "Cover studies": four single A4 pages, one picture, one style. */
export const COVER_STUDIES = {
  fixture: "cover-studies",
  file: "cover-studies.idml",
  title: "Cover studies",
  pageCount: 4,
  style: "Cover line",
  picture: { frame: "Fold detail", link: "fold-detail.tif", page: 1 },
} as const;

export type ReferenceDocument = typeof FIELDWORK | typeof COVER_STUDIES;

/** The document's file on disk. */
export function path(doc: ReferenceDocument): string {
  return generatedFixture(doc.fixture);
}

interface CanvasProbe {
  __canvas?: {
    ready?: boolean;
    handle?: { docId?: unknown; pageCount?: number } | null;
  };
}

/** The open document's id and page count, once the editor has built it. */
function openDocument(target: Target) {
  return scopeOf(target).page.evaluate(() => {
    const c = (globalThis as unknown as CanvasProbe).__canvas;
    return c?.ready
      ? {
          id: String(c.handle?.docId ?? ""),
          pages: c.handle?.pageCount ?? 0,
        }
      : null;
  });
}

/** Open `doc` through File ▸ Open… and wait until it is the open
 *  document. */
export async function open(
  target: Target,
  doc: ReferenceDocument,
): Promise<void> {
  const scope = scopeOf(target);
  const before = (await openDocument(scope))?.id ?? "";
  const chooser = scope.page.waitForEvent("filechooser");
  await menus.run(scope, ["File", "Open…"]);
  await (await chooser).setFiles(path(doc));
  await expect
    .poll(
      async () => {
        const now = await openDocument(scope);
        return now !== null && now.id !== before ? now.pages : -1;
      },
      { message: `${doc.title} opens`, timeout: 60_000 },
    )
    .toBe(doc.pageCount);
}

/** The part of the chrome that names the open document: the legacy
 *  header's chip, the first entry of the Direct Layout document row. */
export function named(target: Target, name: string): Locator {
  const { root, names } = scopeOf(target);
  return root
    .getByRole("banner")
    .or(root.getByRole("navigation", { name: names.location, exact: true }))
    .getByText(name, { exact: true })
    .first();
}
