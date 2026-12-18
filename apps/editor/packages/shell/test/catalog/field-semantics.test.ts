/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The field semantics of Direct Layout §3: a field's state with its value's
// standing (catalog/property-field-model.ts), the provenance that lifts a
// plain value into it (catalog/property-provenance.ts, over the engine's
// batched provenance read), and one draft per property
// and target across the views that show it (catalog/field-draft.ts).

import { describe, expect, test } from "bun:test";

import type {
  PropertyFact,
  PropertyProvenance as ProvenanceAnswer,
  ValueSource,
} from "@paged-media/client";
import { createStrings } from "@paged-media/strings";

import {
  createFieldDraftStore,
  fieldDraftKey,
} from "../../src/catalog/field-draft";
import {
  fieldValueOf,
  fieldValueStateOf,
  hasFieldValue,
  readStateOf,
  reduceValues,
  type FieldState,
} from "../../src/catalog/property-field-model";
import {
  clearPropertyMutation,
  lockOwnerOf,
  provenanceOf,
  withProvenance,
} from "../../src/catalog/property-provenance";

const strings = createStrings();

/** One fact of a provenance answer. */
function fact(
  property: string,
  path: string,
  value: unknown,
  source: ValueSource,
  shadowed: Array<{ value: unknown; source: ValueSource }> = [],
): PropertyFact {
  return { property, path, value, unit: "pt", source, shadowed };
}

/** One address's answer. */
function answer(address: string, facts: PropertyFact[]): ProvenanceAnswer {
  return {
    address,
    found: true,
    error: null,
    facts,
    styles: [],
    mixed: false,
    runs: [],
    runsTruncated: false,
    unknown: [],
  };
}

const report = (items: ProvenanceAnswer[]) => ({
  items,
  docId: "d1",
  revision: 18,
});

const style = (name: string) => ({
  kind: "style" as const,
  style: { collection: "paragraph", id: `ParagraphStyle/${name}`, name },
  depth: 0,
});

describe("field states", () => {
  test("disagreeing values are mixed with a count; agreeing ones a value", () => {
    const v = (value: unknown) => ({ kind: "value", value }) as const;
    expect(reduceValues([v(1), v(2), v(2), v(3)])).toEqual({
      state: "mixed",
      count: 3,
    });
    expect(reduceValues([v(1), v(1)])).toEqual({ state: "value", value: 1 });
  });

  test("a standing state carries its value; the read side sees a value", () => {
    const states: FieldState[] = [
      { state: "inherited", value: 112, source: "Feature title" },
      { state: "local", value: 106, inherited: 112, source: "Feature title" },
      { state: "bound", value: "Lisbon", source: "Cities", record: "7" },
      { state: "locked", value: 10, owner: "Layer Masthead" },
    ];
    for (const s of states) {
      expect(hasFieldValue(s)).toBe(true);
      expect(readStateOf(s)).toBe("value");
    }
    expect(fieldValueOf(states[1]!)).toBe(106);
    const unavailable: FieldState = {
      state: "unavailable",
      reason: "the image has no profile",
    };
    expect(fieldValueOf(unavailable)).toBeUndefined();
    expect(readStateOf(unavailable)).toBe("absent");
  });

  test("each state in the kit's words; a plain value needs none", () => {
    const fmt = (v: unknown) => `${String(v)} pt`;
    expect(
      fieldValueStateOf(
        { state: "local", value: 106, inherited: 112, source: "Feature title" },
        fmt,
      ),
    ).toEqual({ state: "local", inherited: "112 pt", source: "Feature title" });
    expect(
      fieldValueStateOf({ state: "locked", value: 1, owner: "Master A" }),
    ).toEqual({ state: "locked", owner: "Master A" });
    expect(fieldValueStateOf({ state: "mixed", count: 2 })).toEqual({
      state: "mixed",
      count: 2,
    });
    expect(fieldValueStateOf({ state: "value", value: 3 })).toBeNull();
  });
});

describe("provenance", () => {
  test("a size from the paragraph style is inherited from it", () => {
    const p = provenanceOf(
      report([
        answer("storyRange:s1@0..5", [
          fact("pointSize", "characterFontSize", 112, style("Feature title")),
        ]),
      ]),
      "characterFontSize",
      strings,
    );
    expect(p).toEqual({
      // The style it comes from, by identity: what "Show Feature title"
      // opens without applying anything (Direct Layout §32, Inherited).
      standing: {
        kind: "inherited",
        source: "Feature title",
        style: {
          collection: "paragraph",
          id: "ParagraphStyle/Feature title",
          name: "Feature title",
        },
      },
      lockedBy: null,
      revision: 18,
      docId: "d1",
      clearPath: "characterFontSize",
    });
    expect(withProvenance({ state: "value", value: 112 }, p)).toEqual({
      state: "inherited",
      value: 112,
      source: "Feature title",
    });
  });

  test("a leading set on the run is local over the style's, and a reset clears it there", () => {
    const p = provenanceOf(
      report([
        answer("storyRange:s1@0..5", [
          fact("leading", "characterLeading", 106, { kind: "character" }, [
            { value: 112, source: style("Feature title") },
          ]),
        ]),
      ]),
      "characterLeading",
      strings,
    );
    expect(p?.localAt).toEqual(["storyRange:s1@0..5"]);
    expect(withProvenance({ state: "value", value: 106 }, p)).toEqual({
      state: "local",
      value: 106,
      inherited: 112,
      source: "Feature title",
    });
    expect(
      clearPropertyMutation(p!.localAt!, p!.clearPath!) as unknown,
    ).toEqual({
      op: "clearProperty",
      args: { address: "storyRange:s1@0..5", path: "characterLeading" },
    });
  });

  test("several targets: one standing where they agree; a reset is one batch", () => {
    const local = (address: string) =>
      answer(address, [
        fact("strokeWeight", "frameStrokeWeight", 2, { kind: "item" }, [
          { value: 1, source: style("Box") },
        ]),
      ]);
    const p = provenanceOf(
      report([local("rectangle:u1"), local("rectangle:u2")]),
      "frameStrokeWeight",
      strings,
    );
    expect(p?.standing).toEqual({
      kind: "local",
      inherited: 1,
      source: "Box",
    });
    expect(
      clearPropertyMutation(p!.localAt!, p!.clearPath!) as unknown,
    ).toEqual({
      op: "batch",
      args: {
        ops: [
          {
            op: "clearProperty",
            args: { address: "rectangle:u1", path: "frameStrokeWeight" },
          },
          {
            op: "clearProperty",
            args: { address: "rectangle:u2", path: "frameStrokeWeight" },
          },
        ],
      },
    });
    // One inherits, the other is local: no one standing.
    const mixedStanding = provenanceOf(
      report([
        local("rectangle:u1"),
        answer("rectangle:u2", [
          fact("strokeWeight", "frameStrokeWeight", 1, style("Box")),
        ]),
      ]),
      "frameStrokeWeight",
      strings,
    );
    expect(mixedStanding).toBeNull();
  });

  test("a mixed range answers from its runs: local where any run is", () => {
    const run = (start: number, end: number, f: PropertyFact) => ({
      start,
      end,
      paragraph: 0,
      paragraphStyle: style("Feature title").style,
      characterStyle: null,
      properties: [f],
      overrides: 0,
    });
    const item = {
      ...answer("storyRange:s1@0..11", []),
      mixed: true,
      runs: [
        run(
          0,
          5,
          fact("leading", "characterLeading", 106, { kind: "character" }, [
            { value: 112, source: style("Feature title") },
          ]),
        ),
        run(
          5,
          11,
          fact("leading", "characterLeading", 112, style("Feature title")),
        ),
      ],
    };
    // The runs disagree about the standing: none is shown.
    expect(
      provenanceOf(report([item]), "characterLeading", strings),
    ).toBeNull();
  });

  test("a lock wins, and names its owner", () => {
    const owner = lockOwnerOf(
      {
        lock: {
          locked: true,
          reasons: [{ kind: "layer", id: "u9", name: "Masthead" }],
        },
      } as never,
      strings,
    );
    const p = provenanceOf(report([]), "frameStrokeWeight", strings, owner);
    expect(withProvenance({ state: "value", value: 1 }, p)).toEqual({
      state: "locked",
      value: 1,
      owner: "Layer Masthead",
    });
  });

  test("an unknown path and no facts change nothing", () => {
    expect(
      provenanceOf(
        report([answer("rectangle:u1", [])]),
        "frameOpacity",
        strings,
      ),
    ).toBeNull();
    const plain: FieldState = { state: "mixed", count: 2 };
    expect(
      withProvenance(plain, {
        standing: { kind: "inherited", source: "x" },
        lockedBy: null,
        revision: 1,
      }),
    ).toBe(plain);
  });
});

describe("one draft per property and target", () => {
  test("the key ignores the order a view lists the targets in", () => {
    expect(fieldDraftKey("frameStrokeWeight", ["b", "a"])).toBe(
      fieldDraftKey("frameStrokeWeight", ["a", "b"]),
    );
    expect(fieldDraftKey("frameStrokeWeight", ["a"])).not.toBe(
      fieldDraftKey("frameOpacity", ["a"]),
    );
  });

  test("a draft keeps its coalesce key while it is typed, from any view, and a new one starts afresh", () => {
    const store = createFieldDraftStore();
    let changes = 0;
    const stop = store.subscribe(() => (changes += 1));
    const key = fieldDraftKey("characterFontSize", ["storyRange:s1@0..5"]);
    const first = store.set(key, "1", "bar");
    const second = store.set(key, "11", "panel");
    expect(second.coalesceKey).toBe(first.coalesceKey);
    expect(store.get(key)).toMatchObject({ text: "11", view: "panel" });
    expect(changes).toBe(2);
    store.clear(key);
    expect(store.get(key)).toBeNull();
    expect(changes).toBe(3);
    expect(store.set(key, "2", "bar").coalesceKey).not.toBe(first.coalesceKey);
    stop();
  });
});
