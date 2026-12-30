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

// `paged.insert.barcode` — Insert barcode…: a data string in EAN-13, UPC-A,
// Code-128 or QR, drawn as vector modules on the current page.
//
// The engine draws the symbol (`insertBarcode`, engine ADR 1529): it encodes
// the data and makes one group of black shapes on the page, one undo step.
// So doc and slide, which have no data module of their own, get the same
// insert as every other document. paged.data's bound barcode draws a symbol
// from a record; this one, from a typed string.
//
// RUN BARE (the menu row, the palette) the command opens the Barcode dialog;
// run with a payload (`symbology`, `data`, optionally `width`, `height`,
// `quietZone`, `cx`, `cy` page-local pt and a `page` id) it inserts, and the
// symbol is selected. The dialog's OK runs the same command.

import {
  commandNeeds,
  placed,
  scopeOf,
  type CommandContribution,
  type PagedEditor,
  type RouteContribution,
} from "@paged-media/shell";
import type { InsertBarcode } from "@paged-media/client";
import { mutateAndSelect } from "@paged-media/tools";
import { defineMessages, t } from "@paged-media/strings";

import {
  blockedFor,
  currentPageTarget,
  insertApplies,
  outcomeOf,
  refused,
  refusedTap,
  REFUSED,
  type InsertOutcome,
  type InsertReport,
} from "./insert";
import { layoutPages } from "../ui/layout";
import { openBarcodeDialog } from "../panels/geometry/barcode-dialog";

const M = defineMessages("app.barcodeCommands", {
  title: "Insert: Barcode…",
  noData: "a barcode needs data to encode.",
});

export const PAGED_INSERT_BARCODE = "paged.insert.barcode";

const VERB = "Insert barcode";

/** The symbologies the engine encodes, in the dialog's order. */
export const BARCODE_SYMBOLOGIES = ["ean13", "upca", "code128", "qr"] as const;
export type BarcodeSymbology = (typeof BARCODE_SYMBOLOGIES)[number];

/** Whether a payload carries any barcode parameter (so the command inserts
 *  rather than opening the dialog). */
export function hasBarcodeParams(payload: unknown): boolean {
  const p = (payload ?? {}) as Record<string, unknown>;
  return ["symbology", "data", "width", "height", "quietZone", "cx", "cy"].some(
    (k) => k in p,
  );
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Insert a barcode: centred on the current page unless the payload names a
 *  page and a centre. */
export async function insertBarcode(
  paged: PagedEditor,
  report: InsertReport,
  payload?: Record<string, unknown>,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, VERB)) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const symbology = String(payload?.symbology ?? "qr");
  const data = String(payload?.data ?? "");
  if (data.length === 0) {
    report("error", refused(VERB, t(M.noData)));
    return REFUSED;
  }
  let pageId = target.pageId;
  let rect = target.rect;
  const named = typeof payload?.page === "string" ? payload.page : null;
  const handle = paged.document.handle;
  if (named && handle) {
    const i = handle.pageIds.indexOf(named);
    const places = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
    if (i >= 0 && places[i]) {
      pageId = handle.pageIds[i]!;
      rect = places[i]!;
    }
  }
  const cx = num(payload?.cx);
  const cy = num(payload?.cy);
  const width = num(payload?.width);
  const height = num(payload?.height);
  const quietZone = num(payload?.quietZone);
  const args: InsertBarcode = {
    pageId: pageId as string,
    symbology,
    data,
    ...(quietZone !== null
      ? { quietZone: Math.max(0, Math.round(quietZone)) }
      : {}),
    ...(width !== null ? { width } : {}),
    ...(height !== null ? { height } : {}),
    ...(cx !== null || cy !== null
      ? { center: [cx ?? rect.w / 2, cy ?? rect.h / 2] }
      : {}),
  };
  const reply = await mutateAndSelect(
    paged,
    { op: "insertBarcode", args },
    "insertBarcode",
    refusedTap(report, VERB),
  );
  return outcomeOf(reply);
}

/** Gated like every insert: a document, at its root. */
export function buildBarcodeCommands(
  report: InsertReport,
  clear: () => void,
): CommandContribution[] {
  return [
    {
      id: PAGED_INSERT_BARCODE,
      get title() {
        return t(M.title);
      },
      category: "Insert",
      when: insertApplies,
      applicability: commandNeeds("document", "outsideContext"),
      handler: (paged, payload) => {
        if (!hasBarcodeParams(payload)) {
          openBarcodeDialog(scopeOf(paged));
          return undefined;
        }
        clear();
        return insertBarcode(
          paged as PagedEditor,
          report,
          payload as Record<string, unknown>,
        );
      },
    },
  ];
}

/** Object > Insert barcode…, beside the other inserts. The gate is the
 *  inserts' own (a document at its root), so the row is there in every
 *  kind of document: doc and slide included. */
export const BARCODE_MENU_ITEMS: RouteContribution[] = [
  placed(PAGED_INSERT_BARCODE, { when: insertApplies }),
];
