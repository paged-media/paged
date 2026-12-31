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

// The two sides a module's calls are compared on: the editor's engine with
// every module loaded, and a script of the native `paged`
// (`surface-commands.test.ts`, `surface-fields.test.ts`).

import { expect } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import { dataBundle } from "@paged-media/data";
import { docBundle } from "@paged-media/doc";
import { drawBundle } from "@paged-media/draw";
import { imageBundle } from "@paged-media/image";
import { pdfBundle } from "@paged-media/pdf";
import { createHeadlessHost } from "@paged-media/plugin-sdk";
import { publishBundle } from "@paged-media/publish";
import { sheetBundle } from "@paged-media/sheet";
import { slideBundle } from "@paged-media/slide";
import { storedZip } from "@paged-media/test-kit";
import { webBundle } from "@paged-media/web";

import { contents, pdfObjects } from "./file-parts";
import type { Calls } from "./module-chains";
import { pagedBinary } from "./parity/doors";

export const REPO = resolve(import.meta.dir, "../../../../../..");
const FALLBACK = join(REPO, "engine/core/corpus/fonts/Inter.ttf");

/** The host the last one gets reads the document's container. */
const BUNDLES = [
  drawBundle,
  webBundle,
  dataBundle,
  imageBundle,
  publishBundle,
  pdfBundle,
  docBundle,
  sheetBundle,
  slideBundle,
];

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

/** The native program, null where there is none. */
export const paged = pagedBinary();

/** What `paged` prints, run with `args`. */
export function command(...args: string[]): string {
  return execFileSync(paged!, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** The document a chain starts from, under its file's name: a module names
 *  what it writes after that, the editor's host without a window `document`. In the folder `work`. */
export function start({ on, as, parts }: Partial<Calls>, work: string): string {
  const name = as ?? basename(on ?? "document", extname(on ?? ""));
  const doc = join(work, `${name}.paged`);
  if (on) command("export", join(REPO, on), "-o", doc, "--no-system-fonts");
  else command("new", "-o", doc);
  for (const [path, value] of Object.entries(parts ?? {})) {
    const part = join(work, "part.json");
    writeFileSync(part, JSON.stringify(value));
    command("parts", "write", doc, path, part, "--save");
  }
  return doc;
}

/** The document at `path` in the editor's engine, every module loaded. */
export async function editorOf(path: string) {
  const h = await createHeadlessHost({
    resolveFrom: join(REPO, "modules/doc/packages/doc-bundle/test/"),
    console: quiet,
    engineShaper: true,
    defaultFont: new Uint8Array(readFileSync(FALLBACK)),
  });
  for (const bundle of BUNDLES) h.loadBundle(bundle);
  await h.load(new Uint8Array(readFileSync(path)));
  return h;
}

/** The script text that defines `m`, the doors of {@link Modules}, each
 *  answer said, and the files the calls bring. */
export function doors(brought: Calls["files"] = {}): string {
  const files = Object.entries(brought).map(([name, file]) => {
    const bytes =
      typeof file === "string"
        ? readFileSync(join(REPO, file))
        : storedZip(file);
    return [name, Buffer.from(bytes)] as const;
  });
  const as = (encoding: BufferEncoding) =>
    JSON.stringify(
      Object.fromEntries(
        files.map(([n, file]) => [n, file.toString(encoding)]),
      ),
    );
  return `
const FILES = ${as("base64")};
const HEX = ${as("hex")};
const A = "plugin:media.paged.";
const bytes = (name) => HEX[name].match(/../g).map((byte) => parseInt(byte, 16));
const tried = async (call, ask) => {
  let answer;
  try { answer = JSON.parse((await ask()) ?? "null"); }
  catch (e) { answer = { refused: e.message }; }
  console.log(JSON.stringify([call, answer]));
  return answer;
};
const m = {
  file: (name) => FILES[name],
  run: (id, args = {}) => tried(id, () => paged.invoke("media.paged." + id, args)),
  op: (tag, args) => tried(tag, () => paged.invoke("core." + tag, args)),
  // A module's object answers the bare value, an engine's a typed one.
  get: async (at, path) => {
    const got = await tried(at + " " + path, () => paged.get(at.replace(/^(?=\\w+\\/)/, A), path));
    return got?.type ? got.value : got;
  },
  list: (kind) => tried("list " + kind, () => paged.query(A + kind)),
  rows: (name) => tried("rows " + name, () => paged.collection(name)),
  fill: (frame, file) => tried("fill " + file, () => paged.replaceImageBytes(frame.split(":").pop(), bytes(file))),
  query: (selector) => tried("query " + selector, () => paged.query(selector)),
  write: (...ops) => tried("write", () => paged.batch(ops.map((op) => {
    if (!Array.isArray(op)) return op;
    const address = op[0].replace(/^(?=\\w+\\/)/, A);
    const [, path, value] = op;
    return path ? { op: "set", address, path, value } : { op: "delete", address };
  }))),
};
`;
}

export interface Ran {
  /** What each call answered, as JSON. */
  said: string[];
  document: Map<string, Buffer>;
}

const digest = (parts: Map<string, Buffer>) =>
  [...parts]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(
      ([path, bytes]) =>
        `${path} ${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}`,
    );

/** A file a call answers with, by its contents: how a zip or a PDF is packed
 *  is not one (`surface-outputs.test.ts` says so of the exports). */
const byContent = (text: string) =>
  text
    .replace(/"(UEsDB[\w+/=]+)"/g, (_, file: string) =>
      JSON.stringify(digest(contents(Buffer.from(file, "base64")))),
    )
    .replace(/"(JVBERi[\w+/=]+)"/g, (_, file: string) =>
      JSON.stringify(digest(pdfObjects(Buffer.from(file, "base64")))),
    );

const TIME = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z?/g;
const GUID = /[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}/g;

/** What a run printed and left, without what names the moment: a comment's
 *  time, and the id made from it. */
export function ran(printed: string[], bytes: Uint8Array): Ran {
  const said = printed.map((line) => byContent(line.replace(/^\[log\] /, "")));
  expect(said.pop()).toBe("done");
  const made = new Map<string, string>();
  for (const line of said)
    for (const [id] of line.matchAll(GUID))
      if (!made.has(id)) made.set(id, `made ${made.size}`);
  const recent = (at: string) => Math.abs(Date.parse(at) - Date.now()) < 864e5;
  const settled = (text: string) =>
    text
      .replace(TIME, (at) => (recent(at) ? "now" : at))
      .replace(GUID, (id) => made.get(id) ?? id);
  const document = contents(bytes);
  for (const [path, part] of document)
    document.set(path, Buffer.from(settled(part.toString("latin1")), "latin1"));
  withoutHistory(document);
  return { said: said.map(settled), document };
}

/** Leave out what a workbook or a data session keeps of its past beside the
 *  version the document names, and its working copy: the editor writes both
 *  when it saves, the command with each change (sheet ADR 539, data ADR
 *  559). */
function withoutHistory(document: Map<string, Buffer>): void {
  const model = document
    .get("paged/core/model/document.pgm")!
    .toString("latin1");
  const PAST = /^paged\/media\.paged\.(sheet|data)\/(.*)$/;
  const named = new Set<string>();
  const copies: [module: string, path: string][] = [];
  for (const path of document.keys()) {
    const [, module, name] = PAST.exec(path) ?? [];
    if (!module || !name) continue;
    const hash = /^(?:versions|placements|sessions)\/([0-9a-f]+)/.exec(
      name,
    )?.[1];
    if (hash && !model.includes(hash)) document.delete(path);
    else if (hash) named.add(module);
    else if (/^(?:workbook|session)\./.test(name)) copies.push([module, path]);
  }
  for (const [module, path] of copies)
    if (named.has(module)) document.delete(path);
}
