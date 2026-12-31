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

// The modules' commands and objects called in the editor and from a native
// script (PM-0026 §6): the same calls on the same document give the same
// answers and the same document, part by part. The calls are in
// `module-chains.ts`.
//
// It needs a `paged` binary (`PAGED_CLI_BIN`): without one it says
// `unavailable` and passes, unless `PAGED_REQUIRE_PAGED_CLI=1`.

import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";

import { dataBundle } from "@paged-media/data";
import { docBundle } from "@paged-media/doc";
import { createHeadlessHost } from "@paged-media/plugin-sdk";
import { imageBundle } from "@paged-media/image";
import { pdfBundle } from "@paged-media/pdf";
import { publishBundle } from "@paged-media/publish";
import { sheetBundle } from "@paged-media/sheet";
import { slideBundle } from "@paged-media/slide";
import { drawBundle } from "@paged-media/draw";
import { storedZip } from "@paged-media/test-kit";
import { webBundle } from "@paged-media/web";

import { contents, differing, pdfObjects } from "./file-parts";
import { type Calls, type Chain, CHAINS } from "./module-chains";
import { pagedBinary, unavailable } from "./parity/doors";

const REPO = resolve(import.meta.dir, "../../../../../..");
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

const paged = pagedBinary();
const work = mkdtempSync(join(tmpdir(), "paged-surface-commands-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function command(...args: string[]): string {
  return execFileSync(paged!, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** The commands `module-commands.json` says run everywhere. */
const EVERYWHERE = new Set(
  Object.values(
    JSON.parse(
      readFileSync(
        join(REPO, "engine/core/docs/reference/module-commands.json"),
        "utf8",
      ),
    ) as Record<string, { commands: Record<string, unknown> }>,
  ).flatMap(({ commands }) =>
    Object.keys(commands).filter((id) => commands[id] === "everywhere"),
  ),
);

/** The document a chain starts from, under its file's name: a module names
 *  what it writes after that, the editor's host without a window `document`. */
function start(chain: Chain): string {
  const { on, as, parts }: Partial<Calls> = "script" in chain ? {} : chain;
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

/** A script the native host's own test runs (`paged-host/tests/scripts`), each
 *  command's answer said beside what the script says. */
function scripted(name: string): string {
  const at = join(REPO, "engine/core/crates/paged-host/tests/scripts");
  const [module] = name.split("/");
  const commands = JSON.stringify([...EVERYWHERE]);
  const text = [`${module}/prelude.js`, `${name}.js`].map((file) =>
    readFileSync(join(at, file), "utf8"),
  );
  return `
const EVERYWHERE = new Set(${commands});
const said = new Proxy(paged, {
  get(host, door) {
    const own = host[door];
    if (typeof own !== "function") return own;
    if (door === "commands") return async (module) => {
      const known = JSON.parse(await own.call(host, module));
      return JSON.stringify(known.filter(({ id }) => EVERYWHERE.has(id)));
    };
    if (door !== "invoke") return own.bind(host);
    return async (id, args) => {
      host.clearSelection(); // the command line has none
      const answer = await own.call(host, id, args);
      console.log(JSON.stringify([id.replace("media.paged.", ""), JSON.parse(answer ?? "null")]));
      return answer;
    };
  },
});
(async (paged) => {
${text.join("\n")}
})(said).then(() => console.log("done"), (e) => console.log("threw " + e.message));
`;
}

/** The chain as a script: the doors of {@link Modules}, each answer said. */
function script(chain: Chain): string {
  if ("script" in chain) return scripted(chain.script);
  const files = Object.entries(chain.files ?? {}).map(([name, file]) => {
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
  get: async (at, path) => (await tried(at + " " + path, () => paged.get(at.replace(/^(?=\\w+\\/)/, A), path)))?.value,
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
(${chain.run})(m).then(() => console.log("done"), (e) => console.log("threw " + e.message));
`;
}

interface Ran {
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
function ran(printed: string[], bytes: Uint8Array): Ran {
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

function native(doc: string, source: string): Ran {
  const file = join(work, "chain.js");
  writeFileSync(file, source);
  const out = join(work, "native.paged");
  const args = ["script", doc, file, "-o", out, "--no-system-fonts"];
  const printed = command(...args).split("\n");
  return ran(
    printed.filter((line) => line.startsWith("[log] ")),
    new Uint8Array(readFileSync(out)),
  );
}

/** Those no chain gets an answer from, and what holds them instead. */
const ELSEWHERE: Record<string, string> = Object.fromEntries(
  ["bakeWebFrame", "renderWebFlow", "renderWebFrame"].map((command) => [
    `media.paged.web.command.${command}`,
    "draws with the web engine, which this host does not load: " +
      "`web-conformance/objects` is run on both sides (web ADR 420)",
  ]),
);

/** The commands a chain got an answer from. */
const answered = new Set<string>();

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

async function editor(doc: string, source: string): Promise<Ran> {
  const h = await createHeadlessHost({
    resolveFrom: join(REPO, "modules/doc/packages/doc-bundle/test/"),
    console: quiet,
    engineShaper: true,
    defaultFont: new Uint8Array(readFileSync(FALLBACK)),
  });
  try {
    for (const bundle of BUNDLES) h.loadBundle(bundle);
    await h.load(new Uint8Array(readFileSync(doc)));
    const run = await h.runScript(source, {
      budget: { wall_clock_ms: 100_000 },
    });
    expect(run.error).toBeNull();
    await h.willSave.fire({ format: "paged" });
    return ran(run.output, await h.host.documents.exportPaged());
  } finally {
    h.dispose();
  }
}

describe.skipIf(!paged)("a module's calls are one implementation", () => {
  for (const [name, chain] of Object.entries(CHAINS))
    test(
      name,
      async () => {
        const doc = start(chain);
        const source = script(chain);
        const here = await editor(doc, source);
        const there = native(doc, source);
        for (const line of here.said) {
          if (!/^\["\w+\./.test(line)) continue; // what a script says itself
          const [call, answer] = JSON.parse(line) as [string, unknown];
          if (!(answer as { refused?: string } | null)?.refused)
            answered.add(`media.paged.${call}`);
        }
        const other = here.said.flatMap((answer, i) =>
          answer === there.said[i]
            ? []
            : [{ editor: answer, paged: there.said[i] }],
        );
        expect(other).toEqual([]);
        expect(there.said.length).toBe(here.said.length);
        expect(differing(there.document, here.document)).toEqual([]);
      },
      120_000,
    );
});

test.skipIf(!paged)("every command that runs everywhere answered", () => {
  const left = [...EVERYWHERE].filter((id) => !answered.has(id));
  expect(left.sort()).toEqual(Object.keys(ELSEWHERE).sort());
});

test("a `paged` binary was there to compare with", () => {
  if (!paged) unavailable("paged-cli", "no `paged` binary to compare with");
});
