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

// Another application's file opened, and written back, by the editor's modules
// and by the command line (PM-0026 §6): the `.paged` document each makes of
// it, and the file each writes from that, part by part. The modules' own
// tests say what a document should look like; this one that there is only one.
//
// It needs a `paged` binary (`PAGED_CLI_BIN`): without one it says
// `unavailable` and passes, unless `PAGED_REQUIRE_PAGED_CLI=1`.

import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { inflateSync } from "node:zlib";

import doc from "@paged-media/doc";
import { createHeadlessHost } from "@paged-media/plugin-sdk";
import { sheetBundle as sheet } from "@paged-media/sheet";
import slide from "@paged-media/slide";

import { differing, parts } from "./file-parts";
import { pagedBinary, unavailable } from "./parity/doors";

const REPO = resolve(import.meta.dir, "../../../../../..");
const DOC = "modules/doc/packages/doc-bundle/test/fixtures";
const SLIDE = "modules/slide/slide-conformance/fixtures";
const SHEET = "modules/sheet/corpus/xlsx-corpus";
const FILES: readonly string[] = [
  `${DOC}/structure.docx`,
  `${DOC}/direct-format.docx`,
  `${DOC}/theme-styles.docx`,
  `${DOC}/objects-table-look.docx`,
  `${DOC}/references-sections.docx`,
  `${DOC}/review-body.docx`,
  `${DOC}/cell-comment.docx`,
  `${DOC}/shapes.docx`,
  `${DOC}/picture-body.docx`,
  `${DOC}/charts.docx`,
  `${DOC}/embedded-fonts.docx`,
  `${DOC}/equations-in-cells.docx`,
  `${DOC}/macro-letter.docm`,
  `${DOC}/memo.rtf`,
  `${DOC}/minutes.odt`,
  `${SLIDE}/text.pptx`,
  `${SLIDE}/tables.pptx`,
  `${SLIDE}/charts.pptx`,
  `${SLIDE}/comments.pptx`,
  `${SLIDE}/connectors.pptx`,
  `${SLIDE}/geometry.pptx`,
  `${SLIDE}/placeholders.pptx`,
  `${SLIDE}/patterns.pptx`,
  `${SLIDE}/effects.pptx`,
  `${SHEET}/02-formulas.xlsx`,
  `${SHEET}/06-multisheet-1904.xlsx`,
  `${SHEET}/08-condfmt.xlsx`,
  `${SHEET}/09-chart.xlsx`,
  `${SHEET}/14-textstyles.xlsx`,
  `${SHEET}/16-structure.xlsx`,
  "modules/sheet/packages/sheet-bundle/test/fixtures/shapes.xlsx",
  "modules/data/conformance/publication/lighting/rows-v1.csv",
];
const FALLBACK = join(REPO, "engine/core/corpus/fonts/Inter.ttf");
/** The page a workbook opens on, as the editor's File ▸ Open gives it. */
const WORKBOOK_PAGE = [612, 792] as const;

const DECK = new Set([".pptx"]);
const BOOK = new Set([".xlsx", ".csv"]);
/** Word's one exporter writes the kind the document came from. */
const WRITTEN_AS: Record<string, string> = { ".docm": ".docx" };
/** What is read and not written. */
const READ_ONLY = new Set([".rtf", ".odt"]);

/** A PNG without its packing: the browser's build has another deflate. */
function unpacked(png: Buffer): Buffer {
  const out: Buffer[] = [];
  const packed: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    const end = at + 12 + png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      packed.push(png.subarray(at + 8, end - 4));
    else out.push(png.subarray(at, end));
  }
  return Buffer.concat([...out, inflateSync(Buffer.concat(packed))]);
}

/** How many changes a session had made to a workbook when it placed a table:
 *  it tells two states of one session apart and says nothing else. */
const COUNTED = /(contentVersion(?:\\?"|&quot;):)\d+/g;

/** The parts of a `.paged` file, a picture under the hash of what it shows
 *  wherever it is named by the hash of its bytes. The manifest holds the
 *  hashes of the packed parts. */
function contents(paged: Uint8Array): Map<string, Buffer> {
  const all = parts(paged);
  all.delete("manifest.json");
  const names: [string, string][] = [];
  for (const [path, bytes] of all) {
    const name = basename(path);
    if (
      bytes.toString("latin1", 1, 4) !== "PNG" ||
      !/^[0-9a-f]{32}$/.test(name)
    )
      continue;
    const shown = unpacked(bytes);
    const hash = createHash("md5").update(shown).digest("hex");
    names.push([name, hash]);
    all.delete(path);
    all.set(path.replace(name, hash), shown);
  }
  for (const [path, bytes] of all) {
    let text = bytes.toString("latin1").replace(COUNTED, (_, key) => `${key}0`);
    for (const [name, hash] of names) text = text.replaceAll(name, hash);
    all.set(path, Buffer.from(text, "latin1"));
  }
  return all;
}

const paged = pagedBinary();
const work = mkdtempSync(join(tmpdir(), "paged-surface-sources-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function command(file: string, to: string): Uint8Array {
  const args = ["export", file, "-o", to, "--no-system-fonts"];
  execFileSync(paged!, args, { stdio: ["ignore", "ignore", "pipe"] });
  return new Uint8Array(readFileSync(to));
}

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

/** What the module the file belongs to makes of it: the document, and the
 *  file it writes from that. */
async function editor(file: string) {
  const name = basename(file);
  const extension = extname(name);
  const bytes = new Uint8Array(readFileSync(join(REPO, file)));
  const h = await createHeadlessHost({
    resolveFrom: join(REPO, `${DOC}/`),
    console: quiet,
    engineShaper: true,
    defaultFont: new Uint8Array(readFileSync(FALLBACK)),
  });
  try {
    // The host the last bundle gets reads the document's container.
    for (const bundle of [doc, sheet, slide]) h.loadBundle(bundle);
    if (DECK.has(extension))
      await h.objects.invoke("media.paged.slide.importPptx", { bytes, name });
    else {
      const book = BOOK.has(extension);
      if (book) await h.newBlank(...WORKBOOK_PAGE);
      const importer = h
        .importersContributed()
        .find((i) => i.extensions.includes(extension))!;
      await importer.import({
        name,
        bytes,
        mimeType: "",
        intent: "open",
        ...(book ? { newDocument: true } : {}),
      });
    }
    const exporter = h
      .exportersContributed()
      .find((e) => e.extension === (WRITTEN_AS[extension] ?? extension));
    const back = READ_ONLY.has(extension) ? null : await exporter!.export();
    await h.willSave.fire({ format: "paged" });
    return { document: await h.host.documents.exportPaged(), back };
  } finally {
    h.dispose();
  }
}

describe.skipIf(!paged)(
  "a file opened by its module is the one `paged` opens",
  () => {
    for (const file of FILES)
      test(
        basename(file),
        async () => {
          const source = join(REPO, file);
          const native = command(source, join(work, "native.paged"));
          const made = await editor(file);
          // A workbook is laid out on an open document; the command's is one
          // that was read. Read and written once more, it is told the same way.
          const own = join(work, "editor.paged");
          writeFileSync(own, made.document);
          const document = BOOK.has(extname(file))
            ? command(own, join(work, "again.paged"))
            : made.document;
          expect(differing(contents(native), contents(document))).toEqual([]);

          if (READ_ONLY.has(extname(file))) return;
          const back = command(source, join(work, `back${extname(file)}`));
          expect(Buffer.from(back).equals(made.back!.bytes)).toBe(true);
        },
        120_000,
      );
  },
);

test("a `paged` binary was there to compare with", () => {
  if (!paged) unavailable("paged-cli", "no `paged` binary to compare with");
});
