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

// The recorded wire corpus still parses against the current wire
// (test/wire-corpus-kit.ts says what it is and how it is recorded). This
// file is the run-time half: the corpus is well-formed and covers the kinds
// it is for, the generated typings are the JSON's (their compile-time half
// is `bun run typecheck`), every mutation a request carries validates
// against the engine's JSON Schema, and a detached reply keeps its form.
//
// PAGED_UPDATE_WIRE_CORPUS=1 rewrites corpus.generated.ts from the JSON.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "bun:test";

import {
  CORPUS_DIR,
  CORPUS_TYPES,
  MUTATION_SCHEMA,
  mutationsOf,
  readCorpus,
  renderCorpusTypes,
  validateSchema,
} from "./wire-corpus-kit";

const UPDATE = process.env["PAGED_UPDATE_WIRE_CORPUS"] === "1";
const corpus = readCorpus();
const schema = JSON.parse(readFileSync(MUTATION_SCHEMA, "utf8")) as Record<
  string,
  unknown
>;
const payloadOf = (e: (typeof corpus)[number]) =>
  (e.reply?.["payload"] ?? {}) as Record<string, unknown>;

describe("the wire corpus", () => {
  it("covers requests and replies of every family it is for, the new kinds included", () => {
    const recorded = corpus.filter((e) => e.source === "recorded");
    expect(recorded.length).toBeGreaterThanOrEqual(20);
    const requestKinds = new Set(corpus.map((e) => e.request.kind));
    const replyKinds = new Set(corpus.map((e) => e.reply?.kind));
    for (const k of [
      "hello",
      "newBlankDocument",
      "mutate",
      "undo",
      "redo",
      "requestQuery",
      "exportPdfBegin",
      "exportPdfFinish",
      "exportIdml",
      "exportPaged",
    ])
      expect([...requestKinds], k).toContain(k);
    for (const k of [
      "ready",
      "documentLoaded",
      "mutationApplied",
      "mutationFailed",
      "undoApplied",
      "redoApplied",
      "queryResult",
      "pdfExported",
      "idmlExported",
      "pagedExported",
    ])
      expect([...replyKinds], k).toContain(k);
    // The kinds the recorder's engine may predate: present, by hand if
    // need be (see each entry's `from`).
    expect(
      corpus.some(
        (e) =>
          e.reply?.kind === "mutationApplied" &&
          Array.isArray(payloadOf(e)["changedIds"]),
      ),
      "a mutationApplied with changedIds",
    ).toBe(true);
    expect(
      corpus.some(
        (e) =>
          e.reply?.kind === "mutationFailed" &&
          (payloadOf(e)["error"] as { kind?: string })?.kind === "nonFinite",
      ),
      "a mutationFailed with a nonFinite error",
    ).toBe(true);
    expect(
      corpus.some(
        (e) => e.door === "handleMessageDetached" && e.reply?.["detached"],
      ),
      "a detached export",
    ).toBe(true);
  });

  it("every entry is well-formed: its file, its source, a reply to its request", () => {
    const names = corpus.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const e of corpus) {
      expect(existsSync(join(CORPUS_DIR, `${e.name}.json`)), e.name).toBe(true);
      expect(["recorded", "hand-written"], e.name).toContain(e.source);
      if (e.source === "recorded")
        expect(e.engine, `${e.name}: the engine that answered`).toMatch(
          /^0\.\d+\.\d+/,
        );
      else
        expect(
          e.from?.length ?? 0,
          `${e.name}: say what it was written from`,
        ).toBeGreaterThan(40);
      expect(["handleMessage", "handleMessageDetached"], e.name).toContain(
        e.door,
      );
      expect(Number.isInteger(e.request.seq), e.name).toBe(true);
      expect(typeof e.request.kind, e.name).toBe("string");
      if (e.reply) {
        expect(e.reply.seq, `${e.name}: the reply answers its request`).toBe(
          e.request.seq,
        );
        expect(e.reply.protocol, e.name).toBe(e.request.protocol);
      }
    }
  });

  it("corpus.generated.ts states the JSON as it is (the typecheck runs on it)", () => {
    const want = renderCorpusTypes(corpus);
    if (UPDATE) writeFileSync(CORPUS_TYPES, want);
    expect(
      readFileSync(CORPUS_TYPES, "utf8") === want,
      "corpus.generated.ts is stale: PAGED_UPDATE_WIRE_CORPUS=1 bun test test/wire-corpus.spec.ts",
    ).toBe(true);
  });

  it("every mutation a request carries validates against mutation.schema.json", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const e of corpus)
      for (const m of mutationsOf(e.request)) {
        checked++;
        for (const p of validateSchema(schema, m))
          problems.push(`${e.name}: ${p}`);
      }
    expect(checked).toBeGreaterThanOrEqual(6);
    expect(problems).toEqual([]);
  });

  it("the validator refuses what the schema refuses", () => {
    const bad: Array<[string, unknown]> = [
      ["an unknown op", { op: "noSuchOp", args: {} }],
      ["a missing argument", { op: "moveFrame", args: { frameId: "u1" } }],
      [
        "a string where a number goes",
        { op: "insertText", args: { storyId: "s", offset: "0", text: "x" } },
      ],
      [
        "a negative uint32",
        { op: "insertText", args: { storyId: "s", offset: -1, text: "x" } },
      ],
      [
        "a tuple one short",
        { op: "insertFrame", args: { pageId: "p", bounds: [0, 0, 1] } },
      ],
      [
        "a bad nested op",
        {
          op: "batch",
          args: { ops: [{ op: "moveFrame", args: { transform: [] } }] },
        },
      ],
    ];
    for (const [what, m] of bad)
      expect(validateSchema(schema, m).length, what).toBeGreaterThan(0);
    expect(
      validateSchema(schema, {
        op: "insertFrame",
        args: { pageId: "p", bounds: [0, 0, 1, 1] },
      }),
    ).toEqual([]);
    expect(() => validateSchema({ patternProperties: {} }, {})).toThrow(
      /unknown keyword/,
    );
  });

  it("a detached reply's byte field is empty and the length it names is the file's", () => {
    for (const e of corpus.filter((x) => x.reply?.["detached"])) {
      const note = e.reply!["detached"] as { field: string; len: number };
      expect(e.door, e.name).toBe("handleMessageDetached");
      expect(payloadOf(e)[note.field], `${e.name}: ${note.field}`).toEqual([]);
      expect(note.len, e.name).toBeGreaterThan(0);
    }
  });

  it("a byte field the recorder trimmed is named, and still bytes", () => {
    for (const e of corpus)
      for (const path of e.trimmed ?? []) {
        const field = /^reply\.payload\.(\w+)$/.exec(path)?.[1];
        expect(field, `${e.name}: ${path}`).toBeDefined();
        const bytes = payloadOf(e)[field!] as number[];
        expect(bytes.length, `${e.name}: ${path}`).toBe(16);
        expect(
          bytes.every((b) => Number.isInteger(b) && b >= 0 && b < 256),
        ).toBe(true);
      }
  });
});
