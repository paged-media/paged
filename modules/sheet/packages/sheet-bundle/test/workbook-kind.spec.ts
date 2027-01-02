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

// The workbook as a document of its own (editor ADR 1266): what New, Open,
// Save, Undo and Close do to the session, over a small fake of it; and the
// same through the real engine, where its wasm is built.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";

import type { DocumentFile } from "@paged-media/plugin-api";

import { defaultCsvOptions, type FormatLosses } from "../src/engine-files";
import { createWorkbookSession, type WorkbookSession } from "../src/session";
import type { WorksheetUi } from "../src/surface/worksheet-ui";
import { workbookKind } from "../src/workbook-kind";
import { fakeBundleHost } from "./fake-host";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));

const file = (name: string, text = "", mimeType = ""): DocumentFile => ({
  name,
  bytes: new TextEncoder().encode(text),
  mimeType,
});
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const NOTHING: FormatLosses = {
  macros: false,
  sheets: [],
  formulas: 0,
  formatting: false,
  objects: false,
};

/** The worksheet on screen, with its cells on show. */
const SCREEN = {
  print: () => {},
  shown: () => ({
    finding: 0,
    renaming: null,
    charting: false,
    printing: null,
  }),
  cellAt: () => null,
} satisfies Pick<WorksheetUi, "print" | "shown" | "cellAt">;

/** As much of a session as the kind asks. */
function fakeSession() {
  let revision = 0;
  let editing = false;
  const calls: string[] = [];
  const fake = {
    calls,
    losses: NOTHING,
    refuses: false,
    opens: true,
    chart: false,
    saves: null as Uint8Array | null,
    stopped: false,
    typed: "123",
    edit: () => void (revision += 1),
    startTyping: () => void (editing = true),
  };
  const load = (what: string) => async (_: unknown, name: string) => {
    calls.push(`${what} ${name}`);
    revision += 1;
    return fake.opens;
  };
  const session = {
    state: () => ({
      engine: {
        lossesAs: () => fake.losses,
        hasStopped: () => fake.stopped,
      },
      activeSheet: 2,
      bootError: null,
    }),
    import: load("xlsx"),
    importCsv: load("csv"),
    importOds: load("ods"),
    newWorkbook: async () => void calls.push("new"),
    closeWorkbook: () => void calls.push("close"),
    sheets: () => [{ id: 2, kind: fake.chart ? "chartsheet" : "worksheet" }],
    selectCell: (row: number, col: number) =>
      void calls.push(`cell ${row},${col}`),
    addPicture: (bytes: Uint8Array, name: string) =>
      void calls.push(`picture ${name} ${bytes.length}`),
    editRevision: () => revision,
    cellEditState: () =>
      editing ? { sheet: 2, row: 0, col: 0, text: fake.typed } : null,
    cellInputAt: () => "12",
    commitCellEdit() {
      if (fake.refuses) return false;
      editing = false;
      revision += 1;
      return true;
    },
    saveWorkbookAs: (kind: string) => ({
      bytes: fake.saves ?? new TextEncoder().encode(`${kind} r${revision}`),
      fileName: "x",
    }),
  };
  const the = session as unknown as WorkbookSession;
  return { fake, session: the, kind: workbookKind(() => the) };
}

describe("the workbook kind", () => {
  it("reads the sort of file from its name, or from its type", async () => {
    const { fake, kind } = fakeSession();
    await kind.open(file("Budget.XLSX"));
    await kind.open(file("Lines.tsv"));
    await kind.open(file("Old.ods"));
    await kind.open(file("download", "a,b", "text/csv"));
    expect(fake.calls).toEqual([
      "xlsx Budget.XLSX",
      "csv Lines.tsv",
      "ods Old.ods",
      "csv download.csv",
    ]);
    await expect(kind.open(file("photo.png"))).rejects.toThrow(
      "not a spreadsheet",
    );
  });

  it("shows its pages for Print…, and its cells for another workbook", async () => {
    const { session } = fakeSession();
    const shown: (string | null)[] = [];
    const kind = workbookKind(
      () => session,
      () => ({ ...SCREEN, print: (aim) => void shown.push(aim) }),
    );
    await kind.print!();
    await kind.open(file("Budget.xlsx"));
    await kind.newDocument(file("Invoice.xltx"));
    await kind.close!();
    expect(shown).toEqual(["print", null, null, null]);
  });

  it("takes a dropped picture to the cell under the pointer", async () => {
    const { fake, session } = fakeSession();
    let printing: "print" | null = null;
    const { takes } = workbookKind(
      () => session,
      () => ({
        ...SCREEN,
        shown: () => ({ ...SCREEN.shown(), printing }),
        cellAt: (x) => (x < 100 ? { row: 7, col: 3 } : null),
      }),
    );
    const png = { name: "logo.png", type: "image/png" };
    expect(takes!.accepts(png)).toBe(true);
    // While it is dragged only its type is known.
    expect(takes!.accepts({ name: null, type: "image/jpeg" })).toBe(true);
    for (const name of ["Budget.xlsx", "drawing.svg", "photo.webp"])
      expect(takes!.accepts({ name, type: "" })).toBe(false);

    await takes!.take(file("logo.png", "abc"), { clientX: 8, clientY: 8 });
    await takes!.take(file("logo.png", "abc"), { clientX: 800, clientY: 8 });
    expect(fake.calls).toEqual([
      "cell 7,3",
      "picture logo 3",
      "picture logo 3",
    ]);

    // What is being typed is kept first, or the picture waits.
    fake.startTyping();
    fake.refuses = true;
    await expect(
      takes!.take(file("logo.png", "abc"), { clientX: 8, clientY: 8 }),
    ).rejects.toThrow("does not take this entry");
    expect(fake.calls).toHaveLength(3);

    // A chart's tab and the printed pages have no cells.
    fake.chart = true;
    expect(takes!.accepts(png)).toBe(false);
    fake.chart = false;
    printing = "print";
    expect(takes!.accepts(png)).toBe(false);
  });

  it("says so when a file does not open", async () => {
    const { fake, kind } = fakeSession();
    fake.opens = false;
    await expect(kind.open(file("Broken.xlsx"))).rejects.toThrow("damaged");
  });

  it("makes an untitled workbook from a template", async () => {
    const { fake, kind } = fakeSession();
    await kind.newDocument(file("Invoice.xltx"));
    expect(fake.calls).toEqual(["xlsx Book1.xltx"]);
    expect(kind.formats.find((f) => f.id === "xltx")?.save).toBe(false);
  });

  it("writes a file nobody changed as it came", async () => {
    const { fake, kind } = fakeSession();
    await kind.open(file("Budget.xlsx", "as it came"));
    expect(textOf((await kind.serialize("xlsx")).bytes)).toBe("as it came");
    expect(textOf((await kind.serialize("xlsm")).bytes)).toBe("xlsm r1");
    fake.edit();
    expect(textOf((await kind.serialize("xlsx")).bytes)).toBe("xlsx r2");
  });

  it("keeps its own copy of the file when a host takes the bytes", async () => {
    const { kind } = fakeSession();
    await kind.open(file("Budget.xlsx", "as it came"));
    const { bytes } = await kind.serialize("xlsx");
    // Handed to a worker, the buffer is empty here.
    structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
    expect(bytes.length).toBe(0);
    expect(textOf((await kind.serialize("xlsx")).bytes)).toBe("as it came");

    // And so is the one the host opened it from.
    const mine = file("Budget.xlsx", "as it came");
    await kind.open(mine);
    mine.bytes.fill(0);
    expect(textOf((await kind.serialize("xlsx")).bytes)).toBe("as it came");
  });

  it("writes no empty file", async () => {
    const { fake, kind } = fakeSession();
    fake.saves = new Uint8Array();
    await expect(kind.serialize("xlsx")).rejects.toThrow(
      "could not be written",
    );
  });

  it("writes a CSV file nobody changed as it came", async () => {
    const { fake, kind } = fakeSession();
    fake.losses = { ...NOTHING, formatting: true };
    await kind.open(file("Lines.csv", "00123;x"));
    const { bytes, losses } = await kind.serialize("csv");
    expect(textOf(bytes)).toBe("00123;x");
    expect(losses).toEqual([]);
    fake.edit();
    expect(textOf((await kind.serialize("csv")).bytes)).toBe("csv r2");
  });

  it("says what to do when the engine has stopped", async () => {
    const { fake, kind } = fakeSession();
    fake.saves = new Uint8Array();
    fake.stopped = true;
    await expect(kind.serialize("xlsx")).rejects.toThrow("Reload the page");
    // A file it does not read then is not a damaged one.
    fake.opens = false;
    await expect(kind.open(file("Lines.xlsx"))).rejects.toThrow(
      "Reload the page",
    );
  });

  it("names what a format leaves out", async () => {
    const { fake, kind } = fakeSession();
    expect((await kind.serialize("csv")).losses).toEqual([]);
    fake.losses = {
      macros: true,
      sheets: ["Q2", "Notes"],
      formulas: 1,
      formatting: true,
      objects: true,
    };
    expect((await kind.serialize("csv")).losses).toEqual([
      "Macros",
      "The other 2 sheets: Q2, Notes",
      "1 formula, saved as its value",
      "Formatting",
      "Charts, pictures and comments",
    ]);
    fake.losses = {
      ...NOTHING,
      text: [
        {
          code: "csv.encoding",
          count: 2,
          severity: "approximated",
          items: ["Ω", "ж"],
        },
        { code: "csv.unreadable", count: 2, severity: "dropped" },
      ],
    };
    expect((await kind.serialize("csv")).losses).toEqual([
      "Windows-1252, which has no Ω ж: the file is written in UTF-8",
      "2 characters that could not be read",
    ]);
  });

  it("says when a cell holds typing that is not in the workbook", async () => {
    const { fake, kind } = fakeSession();
    expect(kind.unfinished!()).toBe(false);
    fake.startTyping();
    expect(kind.unfinished!()).toBe(true);
    // Opened with F2, and nothing typed.
    fake.typed = "12";
    expect(kind.unfinished!()).toBe(false);
    fake.typed = "";
    expect(kind.unfinished!()).toBe(true);
    await kind.finishEdit();
    expect(kind.unfinished!()).toBe(false);
  });

  it("puts the cell being typed in first, and says when it cannot", async () => {
    const { fake, kind } = fakeSession();
    await kind.finishEdit();
    expect(kind.revision!()).toBe(0);
    fake.startTyping();
    fake.refuses = true;
    await expect(kind.finishEdit()).rejects.toThrow("does not take this entry");
    fake.refuses = false;
    await kind.finishEdit();
    expect(kind.revision!()).toBe(1);
  });
});

describe.skipIf(!built)(
  `the workbook kind over the engine${built ? "" : " (unavailable: the sheet wasm)"}`,
  () => {
    it("opens, edits, undoes, saves and closes a workbook of no document", async () => {
      const written: string[] = [];
      const session = createWorkbookSession(
        fakeBundleHost({
          supports: (f: string) => f === "storage.blob@1",
          document: {},
          log: { debug() {}, info() {}, warn() {}, error() {} },
          blob: {
            read: async () => null,
            write: async (key: string) => void written.push(key),
          } as never,
        }),
        { detached: true },
      );
      const kind = workbookKind(() => session);
      await kind.newDocument();
      const fresh = kind.revision!();
      expect(session.editCell(0, 0, 0, "=1+2")).toBe(true);
      expect(kind.revision!()).toBeGreaterThan(fresh);
      expect(kind.history!().undo).not.toBeNull();
      expect((await kind.serialize("csv")).losses).toEqual([
        "1 formula, saved as its value",
      ]);
      expect(textOf((await kind.serialize("csv")).bytes)).toContain("3");
      const xlsx = (await kind.serialize("xlsx")).bytes;
      await kind.undo!();
      expect(kind.history!()).toEqual({ undo: null, redo: {} });
      // Reopened, and a damaged file leaves it open.
      await kind.open({ name: "Three.xlsx", bytes: xlsx, mimeType: "" });
      expect((await kind.serialize("xlsx")).bytes).toEqual(xlsx);
      await expect(kind.open(file("Broken.xlsx", "no"))).rejects.toThrow();
      expect((await kind.serialize("xlsx")).bytes).toEqual(xlsx);
      expect(session.state().fileName).toBe("Three.xlsx");
      // Saved under another name, it is that file's: no edit.
      expect(session.editCell(0, 4, 0, '=CELL("filename")')).toBe(true);
      const before = kind.revision!();
      kind.savedAs!("Four.xlsx");
      expect(kind.revision!()).toBe(before);
      expect(textOf((await kind.serialize("csv")).bytes)).toContain(
        "[Four.xlsx]",
      );
      expect(session.exportCsv(defaultCsvOptions())?.fileName).toBe("Four.csv");
      await kind.close!();
      expect(session.state().engine).toBeNull();
      await expect(kind.serialize("xlsx")).rejects.toThrow("no workbook");
      expect(written).toEqual([]);
      session.dispose();
    });
  },
);
