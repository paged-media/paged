// The doors of a workbook's sheets as a whole through the camelCase facade
// over the REAL wasm (sheet ADR 544): moved and copied, what of them is
// printed, and what an AutoFit measures. Skips when the artifact is not built
// (REQUIRE_REAL_ENGINE=1 in CI makes engine-real.spec fail instead).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";

import { wrapEngine, type SheetEngine } from "../src/engine";

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, "..", "bin");
const WASM = join(BIN, "sheet_js_bg.wasm");
const built = existsSync(WASM);

async function engine(): Promise<SheetEngine> {
  const glue = await import(/* @vite-ignore */ join(BIN, "sheet_js.js"));
  glue.initSync({ module: readFileSync(WASM) });
  return wrapEngine(new glue.SheetEngine());
}

describe.skipIf(!built)("sheet doors (real wasm)", () => {
  const names = (e: SheetEngine) => e.listSheets().map((s) => s.name);

  it("moves and copies a sheet, and takes both back", async () => {
    const e = await engine();
    const first = names(e)[0]!;
    e.setCell(0, 0, 0, "7");
    e.addSheet!("Second");
    e.setCell(1, 0, 0, `=${first}!A1*2`);
    e.moveSheet!(0, 1);
    expect(names(e)).toEqual(["Second", first]);
    expect(e.getCellDisplay(0, 0, 0)).toBe("14");
    e.moveSheet!(1, 0);
    expect(names(e)).toEqual([first, "Second"]);

    expect(e.duplicateSheet!(1)).toBe(2);
    expect(names(e)).toEqual([first, "Second", "Second (2)"]);
    expect(e.getCellDisplay(2, 0, 0)).toBe("14");
    e.deleteSheet!(2);
    expect(names(e)).toEqual([first, "Second"]);
    e.dispose();
  });

  it("sets what of a sheet is printed", async () => {
    const e = await engine();
    e.setPrintAreas!(0, ["A1:B4", "D1:E2"]);
    expect(e.printAreas!(0).map((a) => a.range)).toEqual(["A1:B4", "D1:E2"]);
    expect(() => e.setPrintAreas!(0, ["nowhere"])).toThrow();
    expect(e.printAreas!(0)).toHaveLength(2);
    e.setPrintAreas!(0, []);
    expect(() => e.printAreas!(0)).toThrow("no print area");
    e.dispose();
  });

  it("answers what an AutoFit measures", async () => {
    const e = await engine();
    e.setCell(0, 0, 0, "one");
    e.setCell(0, 1, 0, "one");
    e.setCell(0, 2, 0, "two");
    e.setStyle!(0, "A3", { bold: true, wrap: true });
    const [column, ...others] = e.columnTexts!(0, 0, 5);
    expect(others).toEqual([]);
    expect(column).toMatchObject({ index: 0, more: false });
    expect(column!.texts).toMatchObject([
      { text: "one", fontSizePt: 11, bold: false, indentPt: 0 },
      { text: "two", bold: true, wrapPt: 42 },
    ]);
    const rows = e.rowTexts!(0, 0, 9);
    expect(rows.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(rows[2]!.texts.map((t) => t.text)).toEqual(["", "two"]);
    e.setColWidth!(0, 0, 0, e.fitColWidth!(100));
    const [cell] = e.placedRange(0, { range: "A1:A1", sizing: "window" }).cols;
    expect(cell!.widthPt).toBe(106.5);
    e.dispose();
  });

  it("answers under the earlier column widths only while asked to", async () => {
    const e = await engine();
    const width = () =>
      e.placedRange(0, { range: "A1:A1", sizing: "window" }).cols[0]!.widthPt;
    expect(width()).toBe(48);
    expect(e.withEarlierWidths!(width)).toBe(44.2575);
    expect(() =>
      e.withEarlierWidths!(() => {
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(width()).toBe(48);
    e.dispose();
  });
});
