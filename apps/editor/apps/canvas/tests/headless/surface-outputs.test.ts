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

// What the editor writes from a document, held to the command line (PM-0026
// §6): the same document given to the editor's engine and to `paged`, each
// form compared. The native surfaces are held to the command by paged-cli's
// `surface_outputs` test; the table both write is
// `engine/core/docs/reference/surface-outputs.json`.
//
// It needs a `paged` binary (`PAGED_CLI_BIN`): without one it says
// `unavailable` and passes, unless `PAGED_REQUIRE_PAGED_CLI=1`.
// `PARITY_WRITE=1` writes this test's rows.

import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";

import { createHeadlessEditor } from "./harness";
import { pagedBinary, unavailable } from "./parity/doors";

const REPO = resolve(import.meta.dir, "../../../../../..");
const TABLE = join(REPO, "engine/core/docs/reference/surface-outputs.json");

/** The files, as paged-cli's test has them. An Office file is opened by its
 *  module's bundle, whose own tests hold it to `paged`; here the document
 *  `paged` makes of it is given to both. */
const FILES: Readonly<Record<string, string>> = {
  "basic.idml": "engine/core/corpus/ids-scripts/templates/basic.idml",
  "data.paged":
    "modules/data/packages/data-bundle/test/fixtures/native-data.paged",
  "charts.pptx": "modules/slide/slide-conformance/fixtures/charts.pptx",
  "structure.docx":
    "modules/doc/packages/doc-bundle/test/fixtures/structure.docx",
  "formulas.xlsx": "modules/sheet/corpus/xlsx-corpus/02-formulas.xlsx",
};
const PROFILE = join(
  REPO,
  "apps/editor/apps/canvas/demos/assets/demo-cmyk.icc",
);
const DPI = 96;

type Cell = "same" | { is: string; why: string };

const DEFLATE =
  "the browser's build has another deflate: the same parts, packed otherwise";
const SHOWS = "the viewer shows a document and writes none";

/** What each surface is, and why where it is not the command's bytes. The
 *  editor's row is measured here. `paged-node` starts the command
 *  (`apps/cli/test/cli-native.spec.ts`), and the viewer's page digests are
 *  compared by `engine/core/web/idml-viewer/test/bundle.test.ts`. */
const ROWS: Readonly<Record<string, Readonly<Record<string, Cell>>>> = {
  editor: {
    pdf: { is: "same objects", why: DEFLATE },
    png: {
      is: "same pixels",
      why: "the canvas's PNG has an alpha channel, opaque throughout",
    },
    svg: "same",
    paged: { is: "same parts", why: DEFLATE },
    idml: { is: "same parts", why: DEFLATE },
    source: {
      is: "none",
      why: "written by the module's bundle, on the code `paged` links; held to it by the bundles' own tests",
    },
    package: { is: "same parts", why: DEFLATE },
    preflight: {
      is: "same findings",
      why: "without a disk: a link's modification is not checked, and the face that stands in for a missing one is not named",
    },
    digest: "same",
  },
  "paged-node": Object.fromEntries(
    [
      "pdf",
      "png",
      "svg",
      "paged",
      "idml",
      "source",
      "package",
      "preflight",
      "digest",
    ].map((form) => [
      form,
      {
        is: "same",
        why: "it starts `paged`; a plug-in's run hands it the `.paged`",
      },
    ]),
  ),
  viewer: {
    ...Object.fromEntries(
      [
        "pdf",
        "png",
        "svg",
        "paged",
        "idml",
        "source",
        "package",
        "preflight",
      ].map((form) => [form, { is: "none", why: SHOWS }]),
    ),
    digest: "same",
  },
};

/** The files of a zip, a zip inside one by its own. */
function parts(zip: Uint8Array): Map<string, Buffer> {
  const b = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const out = new Map<string, Buffer>();
  const end = b.lastIndexOf("PK\x05\x06", undefined, "latin1");
  let at = b.readUInt32LE(end + 16);
  for (let left = b.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [name, extra, note] = [28, 30, 32].map((o) => b.readUInt16LE(at + o));
    const local = b.readUInt32LE(at + 42);
    const data =
      local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(data, data + b.readUInt32LE(at + 20));
    const bytes = b.readUInt16LE(at + 10) === 0 ? raw : inflateRawSync(raw);
    const path = b.toString("utf8", at + 46, at + 46 + name!);
    if (bytes.subarray(0, 4).equals(Buffer.from("PK\x03\x04", "latin1")))
      for (const [inner, content] of parts(bytes))
        out.set(`${path}/${inner}`, content);
    else out.set(path, bytes);
    at += 46 + name! + extra! + note!;
  }
  return out;
}

/** A PDF's objects, each stream unpacked. */
function objects(pdf: Uint8Array): Map<string, Buffer> {
  const text = Buffer.from(pdf).toString("latin1");
  const out = new Map<string, Buffer>();
  for (const [, id, body] of text.matchAll(/(\d+) 0 obj\s([^]*?)endobj/g)) {
    const stream = /stream\r?\n([^]*)\r?\nendstream/.exec(body!);
    let bytes = Buffer.from(body!, "latin1");
    if (stream) {
      const head = body!.slice(0, stream.index).replace(/\/Length \d+/, "");
      const data = Buffer.from(stream[1]!, "latin1");
      const packed = head.includes("/FlateDecode");
      bytes = Buffer.concat([
        Buffer.from(head, "latin1"),
        packed ? inflateSync(data) : data,
      ]);
    }
    out.set(id!, bytes);
  }
  return out;
}

/** An 8-bit PNG's colours; an alpha channel must be opaque throughout. */
function pixels(png: Uint8Array): { width: number; rgb: Buffer } {
  const b = Buffer.from(png);
  const [width, height] = [b.readUInt32BE(16), b.readUInt32BE(20)];
  const channels = b[25] === 6 ? 4 : 3;
  const packed: Buffer[] = [];
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at))
    if (b.toString("latin1", at + 4, at + 8) === "IDAT")
      packed.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)));
  const data = inflateSync(Buffer.concat(packed));
  const stride = width * channels;
  const rgb = Buffer.alloc(width * height * 3);
  let above = Buffer.alloc(stride);
  for (let y = 0, to = 0; y < height; y += 1) {
    const filter = data[y * (stride + 1)];
    const row = Buffer.from(
      data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)),
    );
    for (let i = 0; i < stride; i += 1) {
      const left = i < channels ? 0 : row[i - channels]!;
      const corner = i < channels ? 0 : above[i - channels]!;
      const up = above[i]!;
      const [l, u, c] = [
        up - corner,
        left - corner,
        left + up - 2 * corner,
      ].map(Math.abs) as [number, number, number];
      const paeth = l <= u && l <= c ? left : u <= c ? up : corner;
      const by = [0, left, up, (left + up) >> 1, paeth][filter!]!;
      row[i] = (row[i]! + by) & 255;
      if (i % channels < 3) rgb[to++] = row[i]!;
      else if (row[i] !== 255) throw new Error(`not opaque in row ${y}`);
    }
    above = row;
  }
  return { width, rgb };
}

/** The names under which `a` and `b` differ. */
function differing(a: Map<string, Buffer>, b: Map<string, Buffer>): string[] {
  const names = new Set([...a.keys(), ...b.keys()]);
  return [...names].filter((n) => !a.get(n) || !b.get(n)?.equals(a.get(n)!));
}

function folder(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      const bytes = readFileSync(path);
      const name = relative(root, path);
      if (/\.(idml|paged)$/.test(name))
        for (const [inner, content] of parts(bytes))
          out.set(`${name}/${inner}`, content);
      else out.set(name, bytes);
    }
  return out;
}

/** A preflight report without what only a host with a disk knows. */
function findings(report: unknown): unknown {
  const { rules, findings, ...rest } = report as {
    rules: { rule: string }[];
    findings: { rule: string; message: string }[];
  };
  return {
    ...rest,
    rules: rules.filter((r) => r.rule !== "links.modified"),
    findings: findings.map((f) =>
      f.rule === "fonts.missing" ? { ...f, message: "" } : f,
    ),
  };
}

const paged = pagedBinary();
const work = mkdtempSync(join(tmpdir(), "paged-surface-outputs-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** What a run of `paged` printed on standard output. */
const command = (...args: string[]): string =>
  execFileSync(paged!, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

/** The JSON object a command printed, its 64-bit numbers as text. */
const json = (out: string): unknown =>
  JSON.parse(
    out.slice(out.indexOf("{")).replace(/([:[,]\s*)(\d{16,})/g, '$1"$2"'),
  );

describe.skipIf(!paged)(
  "the editor writes what the command line writes",
  () => {
    for (const [name, path] of Object.entries(FILES))
      test(name, async () => {
        // The document alone in a folder: the browser reads no files beside it.
        const dir = join(work, basename(name, `.${name.split(".").pop()}`));
        mkdirSync(dir);
        const kind = name.endsWith(".idml") ? "idml" : "paged";
        const doc = join(dir, `doc.${kind}`);
        if (/\.(idml|paged)$/.test(name)) copyFileSync(join(REPO, path), doc);
        else command("export", join(REPO, path), "-o", doc);
        const given = ["--no-system-fonts", "--cmyk-profile", PROFILE];
        const native = (form: string) => join(dir, `native.${form}`);
        for (const form of ["pdf", "idml", "paged"])
          command("export", doc, "-o", native(form), ...given);
        const page = ["render", doc, "--page", "1", ...given, "-o"];
        command(...page, native("png"), "--dpi", String(DPI));
        command(...page, native("svg"));
        command(
          "package",
          doc,
          "-o",
          join(dir, "package"),
          "--no-report",
          ...given,
        );
        const digest = json(command("digest", doc, ...given)) as {
          pageDigests: Record<string, string>;
        };
        const read = (form: string) =>
          new Uint8Array(readFileSync(native(form)));

        const ed = await createHeadlessEditor();
        try {
          const icc = new Uint8Array(readFileSync(PROFILE));
          const { client } = ed;
          const loaded = await client.loadDocument(
            new Uint8Array(readFileSync(doc)),
            undefined,
            icc,
          );
          const same = (a: Map<string, Buffer>, b: Map<string, Buffer>) =>
            expect(differing(a, b)).toEqual([]);

          same(
            objects(read("pdf")),
            objects((await client.exportPdf({} as never)).bytes),
          );
          same(parts(read("idml")), parts((await client.exportIdml()).bytes));
          same(parts(read("paged")), parts(await client.exportPaged()));

          const first = loaded.pageIds[0]!;
          const { svg } = await client.exportSvg(first);
          expect(svg).toBe(readFileSync(native("svg"), "utf8"));
          const width = Math.round((loaded.pageSizesPt[0]![0] * DPI) / 72);
          const shot = await client.requestSnapshot(first, width, DPI);
          const drawn = pixels(new Uint8Array(shot.pngBytes));
          expect(drawn.width).toBe(width);
          expect(drawn.rgb.equals(pixels(read("png")).rgb)).toBe(true);

          const plan = await client.packagePlan({
            name: "doc",
            noReport: true,
          });
          const planned = new Map<string, Buffer>();
          for (const file of plan.files) {
            const bytes = Buffer.from(file.bytes);
            if (/\.(idml|paged)$/.test(file.path))
              for (const [inner, content] of parts(bytes))
                planned.set(`${file.path}/${inner}`, content);
            else planned.set(file.path, bytes);
          }
          same(folder(join(dir, "package")), planned);

          const said = await ed.script(
            "console.log(paged.preflight({})); console.log(paged.digest());",
          );
          expect(said.error).toBeNull();
          const checked = json(command("preflight", doc, "--json", ...given));
          expect(findings(json(said.output[0]!))).toEqual(findings(checked));
          expect(json(said.output[1]!)).toEqual(digest);
        } finally {
          await ed.dispose();
        }
      });
  },
);

test("the table says so", () => {
  if (!paged) unavailable("paged-cli", "no `paged` binary to compare with");
  const text = readFileSync(TABLE, "utf8");
  const table = JSON.parse(text) as {
    files: string[];
    surfaces: Record<string, unknown>;
  };
  const written = JSON.stringify(
    { ...table, surfaces: { ...table.surfaces, ...ROWS } },
    null,
    2,
  );
  if (process.env["PARITY_WRITE"] === "1") writeFileSync(TABLE, `${written}\n`);
  else
    for (const [surface, row] of Object.entries(ROWS))
      expect(table.surfaces[surface]).toEqual(row);
  expect(table.files).toEqual(Object.keys(FILES));
});
