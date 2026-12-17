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
// explanation until its batched read lands), and one draft per property
// and target across the views that show it (catalog/field-draft.ts).

import { describe, expect, test } from "bun:test";

import type { Explanation } from "@paged-media/client";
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
  provenanceOf,
  withProvenance,
} from "../../src/catalog/property-provenance";

const strings = createStrings();

/** An explanation with only what provenance reads filled in. */
function explanation(over: Partial<Explanation> = {}): Explanation {
  return {
    lock: { locked: false, reasons: [] },
    appearance: [],
    text: null,
    revision: 18,
    ...over,
  } as unknown as Explanation;
}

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
      explanation({
        text: {
          mixed: false,
          properties: [
            {
              property: "pointSize",
              value: 112,
              unit: "pt",
              source: style("Feature title"),
              shadowed: [],
            },
          ],
        } as never,
      }),
      "characterFontSize",
      strings,
    );
    expect(p).toEqual({
      standing: { kind: "inherited", source: "Feature title" },
      lockedBy: null,
      revision: 18,
    });
    expect(withProvenance({ state: "value", value: 112 }, p)).toEqual({
      state: "inherited",
      value: 112,
      source: "Feature title",
    });
  });

  test("a leading set on the run is local over the style's", () => {
    const p = provenanceOf(
      explanation({
        text: {
          mixed: false,
          properties: [
            {
              property: "leading",
              value: 106,
              unit: "pt",
              source: { kind: "character" },
              shadowed: [{ value: 112, source: style("Feature title") }],
            },
          ],
        } as never,
      }),
      "characterLeading",
      strings,
    );
    expect(withProvenance({ state: "value", value: 106 }, p)).toEqual({
      state: "local",
      value: 106,
      inherited: 112,
      source: "Feature title",
    });
  });

  test("a lock wins, and names its owner", () => {
    const p = provenanceOf(
      explanation({
        lock: {
          locked: true,
          reasons: [{ kind: "layer", id: "u9", name: "Masthead" }],
        },
      }),
      "frameStrokeWeight",
      strings,
    );
    expect(withProvenance({ state: "value", value: 1 }, p)).toEqual({
      state: "locked",
      value: 1,
      owner: "Layer Masthead",
    });
  });

  test("mixed text, an unknown path and no facts change nothing", () => {
    const mixed = explanation({
      text: {
        mixed: true,
        properties: [
          {
            property: "pointSize",
            value: 12,
            unit: "pt",
            source: { kind: "character" },
            shadowed: [],
          },
        ],
      } as never,
    });
    expect(provenanceOf(mixed, "characterFontSize", strings)).toBeNull();
    expect(provenanceOf(explanation(), "frameOpacity", strings)).toBeNull();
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
