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

// What a save does to a file a person opened, through the real engine: a CSV
// file goes back as the file it was, and a save the engine stops in the
// middle of says so and gives no bytes.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "bun:test";

import type { DocumentFile } from "@paged-media/plugin-api";

import { createWorkbookSession, type WorkbookSession } from "../src/session";
import { workbookKind } from "../src/workbook-kind";
import { fakeBundleHost } from "./fake-host";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin");
const built = existsSync(join(BIN, "sheet_js_bg.wasm"));

const session = (): WorkbookSession =>
  createWorkbookSession(
    fakeBundleHost({
      log: { debug() {}, info() {}, warn() {}, error() {} },
      document: {},
      supports: () => false,
    }),
    { detached: true },
  );
const file = (name: string, bytes: Uint8Array): DocumentFile => ({
  name,
  bytes,
  mimeType: "",
});
/** Text in an encoding of one byte a character. */
const latin = (text: string) =>
  Uint8Array.from(text, (c) => (c === "€" ? 0x80 : c.charCodeAt(0)));
const utf16 = (text: string) => {
  const units = Uint16Array.from(`\uFEFF${text}`, (c) => c.charCodeAt(0));
  return new Uint8Array(units.buffer);
};
const utf8 = (text: string) => new TextEncoder().encode(text);

describe.skipIf(!built)(
  `saving a file that was opened${built ? "" : " (unavailable: the sheet wasm)"}`,
  () => {
    let open: WorkbookSession | null = null;
    async function opened(name: string, bytes: Uint8Array) {
      open = session();
      const kind = workbookKind(() => open!);
      await kind.open(file(name, bytes));
      return { session: open, kind };
    }
    afterEach(() => {
      open?.dispose();
      open = null;
    });

    const LINES = [
      "Nr;Name;Preis;Zahl;Datum",
      "00123;Müller;1.234,50;0,123456789012345;2027-01-02",
      '00124;"Lüster ""A""";9,90;1234567890123456789;1.5.2027',
      "",
    ].join("\r\n");

    for (const [what, bytes] of [
      ["Windows-1252", latin(`${LINES}€`)],
      ["UTF-16", utf16(LINES)],
      ["UTF-8 with a mark", utf8(`\uFEFF${LINES}`)],
      ["UTF-8", utf8(LINES)],
    ] as const)
      it(`changes one field of a ${what} file and no other`, async () => {
        const { session, kind } = await opened("Lines.csv", bytes);
        expect(await kind.serialize("csv")).toEqual({ bytes, losses: [] });

        // Changed and taken back: written anew, and the same file.
        expect(session.editCell(0, 1, 1, "Maier")).toBe(true);
        const changed = (await kind.serialize("csv")).bytes;
        expect(changed).not.toEqual(bytes);
        expect(session.editCell(0, 1, 1, "Müller")).toBe(true);
        expect(await kind.serialize("csv")).toEqual({ bytes, losses: [] });
      });

    it("keeps a tab file's lines through a sort and its undo", async () => {
      const text = "id\tno\n007\t3\n0010\t1\n05\t2.50";
      const { session, kind } = await opened("Lines.tsv", utf8(text));
      session.selectCell(0, 0);
      session.state().selectedRange = "A1:B4";
      expect(session.sortRange(1, true, true)).toEqual({ ok: true });
      const saved = async () =>
        new TextDecoder().decode((await kind.serialize("tsv")).bytes);
      expect(await saved()).toBe("id\tno\n0010\t1\n05\t2.50\n007\t3");
      await kind.undo!();
      expect(await saved()).toBe(text);
      await kind.redo!();
      expect(await saved()).toBe("id\tno\n0010\t1\n05\t2.50\n007\t3");
      await kind.undo!();
      expect(await saved()).toBe(text);
    });

    it("keeps every digit of a number longer than a cell holds", async () => {
      const text = "no;n\n12345678901234567;1\n";
      const { session, kind } = await opened("Lines.csv", utf8(text));
      const saved = async () =>
        new TextDecoder().decode((await kind.serialize("csv")).bytes);
      expect(session.cellInputAt(1, 0)).toBe("12345678901234567");
      expect(session.editCell(0, 1, 0, "12345678901234568")).toBe(true);
      expect(session.editCell(0, 1, 1, "4006381333948")).toBe(true);
      const changed = "no;n\n12345678901234568;4006381333948\n";
      expect(await saved()).toBe(changed);
      await kind.undo!();
      await kind.undo!();
      expect(await saved()).toBe(text);
      await kind.redo!();
      await kind.redo!();
      expect(await saved()).toBe(changed);
    });

    it("keeps the fields through a step that changes the whole workbook", async () => {
      const text = "id;no\n007;3\n0010;1\n";
      const { session, kind } = await opened("Lines.csv", utf8(text));
      // Undone, a deleted sheet is the whole workbook read again.
      expect(session.addSheet("Notes").ok).toBe(true);
      expect(session.deleteSheet(1).ok).toBe(true);
      await kind.undo!();
      await kind.undo!();
      const { bytes } = await kind.serialize("csv");
      expect(new TextDecoder().decode(bytes)).toBe(text);
    });

    it("says before it writes what the file's encoding cannot hold", async () => {
      const { session, kind } = await opened(
        "Lines.csv",
        latin("Name\r\nMüller"),
      );
      expect(session.editCell(0, 1, 0, "Müller Ω")).toBe(true);
      const { bytes, losses } = await kind.serialize("csv");
      expect(losses).toEqual([
        "Windows-1252, which has no Ω: the file is written in UTF-8",
      ]);
      expect(bytes).toEqual(utf8("\uFEFFName\r\nMüller Ω"));
    });

    it("fails and says so when the engine stops in the middle of a save", async () => {
      const first = utf8("a;b\n1;2\n");
      const { session, kind } = await opened("Lines.csv", first);
      expect(session.editCell(0, 1, 0, "5")).toBe(true);
      const copy = (await kind.serialize("xlsx")).bytes;
      const kept = copy.slice();
      expect(session.editCell(0, 1, 1, "6")).toBe(true);
      const revision = kind.revision!();

      // An engine function that runs into `unreachable`.
      const unreachable = Uint8Array.of(
        ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
        ...[1, 4, 1, 0x60, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 0x66, 0, 0],
        ...[0x0a, 5, 1, 3, 0, 0, 0x0b],
      );
      const trap = new WebAssembly.Instance(new WebAssembly.Module(unreachable))
        .exports.f as () => never;
      const glue = (await import("../bin/sheet_js.js")) as unknown as {
        SheetEngine: { prototype: { save_as(ext: string): Uint8Array } };
      };
      const { save_as } = glue.SheetEngine.prototype;
      glue.SheetEngine.prototype.save_as = trap;
      try {
        await expect(kind.serialize("xlsx")).rejects.toThrow(
          "The worksheet's engine has stopped. Reload the page",
        );
      } finally {
        glue.SheetEngine.prototype.save_as = save_as;
      }
      // Nothing it holds is written from then on, in any format, and the
      // change is still one that is not saved.
      for (const format of ["xlsx", "csv"])
        await expect(kind.serialize(format)).rejects.toThrow("has stopped");
      expect(kind.revision!()).toBe(revision);

      // The copy that was made before is whole. This engine cannot read it
      // and does not call it damaged; the next one opens it.
      expect(copy).toEqual(kept);
      await expect(kind.open(file("Lines.xlsx", copy))).rejects.toThrow(
        "has stopped",
      );
      const next = await opened("Lines.xlsx", copy);
      expect(next.session.cellInputAt(1, 0)).toBe("5");
      expect((await next.kind.serialize("xlsx")).bytes).toEqual(kept);
    });
  },
);
