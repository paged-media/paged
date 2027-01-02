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
// How a workbook comes onto paper (sheet ADR 548): every change of a page
// setup is one undo step, and the PDF has the engine's pages.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";
import type { ViewPdfOptions } from "@paged-media/plugin-api";

import { printFileName, printsOnLetter, writePdf } from "../src/printing";
import { createWorkbookSession } from "../src/session";
import { fakeBundleHost } from "./fake-host";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));

/** A host that keeps what is written into a PDF. */
function paper() {
  const log: string[] = [];
  const off = { dispose() {} };
  const host = fakeBundleHost({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    document: { onDidOpen: () => off },
    contribute: {
      viewPdf: (options?: ViewPdfOptions) => {
        let pages = 0;
        log.push(`begin ${options?.title}`);
        return {
          add: async (scene: Uint8Array) => {
            expect(scene.length).toBeGreaterThan(8);
            return ++pages;
          },
          finish: async () => {
            log.push(`finish ${pages}`);
            return {
              bytes: new Uint8Array([37, 80, 68, 70]),
              pages,
              missingFaces: [],
              outlinedFaces: [],
            };
          },
          dispose: () => void log.push("dispose"),
        };
      },
    },
  });
  return { host, log };
}

async function workbook() {
  const { host, log } = paper();
  const session = createWorkbookSession(host, { detached: true });
  await session.newWorkbook();
  for (let row = 0; row < 120; row++)
    session.editCell(0, row, 0, `row ${row + 1}`);
  return { host, log, session };
}

describe("printing a workbook", () => {
  it("names the PDF after the workbook", () => {
    expect(printFileName("Costs 2027.xlsx")).toBe("Costs 2027.pdf");
    expect(printFileName("v1.2 draft.csv")).toBe("v1.2 draft.pdf");
    expect(printFileName(null)).toBe("Book1.pdf");
  });

  it("knows where paper is Letter", () => {
    expect(["en-US", "en", "es-MX"].map(printsOnLetter)).toEqual([
      true,
      true,
      true,
    ]);
    expect(["de", "en-GB", "fr-FR", "ja"].map(printsOnLetter)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it.skipIf(!built)("gives a new sheet the paper of its workbook", async () => {
    const { session } = await workbook();
    session.setPageSetup(0, { paper: { name: "A3" } });
    session.addSheet();
    expect(session.pageSetup(1)!.paper.name).toBe("A3");
  });

  it.skipIf(!built)("changes a page setup in one undo step", async () => {
    const { session } = await workbook();
    const before = session.pageSetup(0)!;
    expect(before.orientation).toBe("portrait");
    const a4 = session.paperSizes().find((p) => p.name === "A4")!;
    expect(
      session.setPageSetup(0, {
        orientation: "landscape",
        paper: { id: a4.id },
        margins: { ...before.margins, left: 72 },
      }),
    ).toEqual({ ok: true });
    expect(session.pageSetup(0)).toMatchObject({
      orientation: "landscape",
      paper: { id: a4.id },
      margins: { left: 72 },
    });
    session.undoCellEdit();
    expect(session.pageSetup(0)).toEqual(before);
    session.redoCellEdit();
    expect(session.pageSetup(0)!.orientation).toBe("landscape");
  });

  it.skipIf(!built)("says what it refuses, and changes nothing", async () => {
    const { session } = await workbook();
    const before = session.pageSetup(0);
    const revision = session.editRevision();
    expect(session.setPageSetup(0, { scale: 1000 }).ok).toBe(false);
    expect(session.setPageSetup(0, { areas: ["nowhere"] }).ok).toBe(false);
    expect(session.pageSetup(0)).toEqual(before);
    expect(session.editRevision()).toBe(revision);
  });

  it.skipIf(!built)("breaks the page at the active cell", async () => {
    const { session } = await workbook();
    const pages = session.printRun({ sheet: 0 }).pages.length;
    session.selectCell(0, 0);
    session.insertPageBreaks();
    expect(session.pageSetup(0)!.breaks).toEqual({ rows: [], cols: [] });
    session.selectCell(9, 1);
    session.insertPageBreaks();
    expect(session.pageSetup(0)!.breaks).toEqual({ rows: [9], cols: [1] });
    expect(session.printRun({ sheet: 0 }).pages.length).toBeGreaterThan(pages);
    session.removePageBreaks();
    expect(session.pageSetup(0)!.breaks).toEqual({ rows: [], cols: [] });
    session.undoCellEdit();
    expect(session.pageSetup(0)!.breaks).toEqual({ rows: [9], cols: [1] });
  });

  it.skipIf(!built)(
    "writes every page of a run, and stops when told",
    async () => {
      const { host, log, session } = await workbook();
      const scope = { sheet: 0 };
      const count = session.printRun(scope).pages.length;
      expect(count).toBeGreaterThan(1);
      const heard: number[] = [];
      const pdf = await writePdf(host, session, scope, {
        title: "Costs",
        written: (n) => heard.push(n) > 0,
      });
      expect(pdf).toMatchObject({ pages: count });
      expect(heard).toEqual(Array.from({ length: count }, (_, i) => i + 1));
      expect(log).toEqual(["begin Costs", `finish ${count}`, "dispose"]);

      log.length = 0;
      expect(
        await writePdf(host, session, scope, {
          title: "No",
          written: () => false,
        }),
      ).toBeNull();
      expect(log).toEqual(["begin No", "dispose"]);

      // Pages of two states of the workbook are no print.
      const writing = writePdf(host, session, scope, {
        title: "Changed",
        written: () => (session.editCell(0, 0, 0, "new"), true),
      });
      expect(writing).rejects.toThrow("changed");
    },
  );
});
