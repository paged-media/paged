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

// Pure host-model translation for the v43 lanes (D-01 variables, D-14 image):
// the engine's resolved values → host Mutations. No host calls — data in,
// mutations out. Rules are the engine's (paged-script data_rule.rs).

import { describe, expect, it } from "bun:test";

import {
  FIELD_PLUGIN,
  backToFront,
  diffFields,
  idmlFit,
  insertFieldMutation,
  ownFields,
  placeableUri,
  setFieldValueMutation,
  type PlaceholderField,
} from "../index";
import type { ImageReference } from "../lowered";

describe("backToFront — field write order [data.lower.v43-consumers]", () => {
  it("orders each story's writes by descending offset, stories in first-seen order [data.lower.v43-consumers]", () => {
    const w = (storyId: string, offset: number) => ({ storyId, offset });
    expect(
      backToFront([w("a", 0), w("b", 4), w("a", 9), w("a", 3), w("b", 1)]),
    ).toEqual([w("a", 9), w("a", 3), w("a", 0), w("b", 4), w("b", 1)]);
  });

  it("does not reorder its input in place [data.lower.v43-consumers]", () => {
    const input = [
      { storyId: "a", offset: 0 },
      { storyId: "a", offset: 5 },
    ];
    backToFront(input);
    expect(input.map((x) => x.offset)).toEqual([0, 5]);
  });
});

describe("data_lower_variable_field (D-01 in-text variables)", () => {
  it("inserts a tagged placeholder field in this plugin's namespace", () => {
    const m = insertFieldMutation("story-1", 0, "v_price", null);
    expect(m.op).toBe("insertField");
    const args = (
      m as { args: { storyId: string; offset: number; field: unknown } }
    ).args;
    expect(args.storyId).toBe("story-1");
    expect(args.offset).toBe(0);
    expect(args.field).toEqual({
      placeholder: { plugin: FIELD_PLUGIN, key: "v_price", value: undefined },
    });
  });

  it("carries a resolved value when present (null → token via undefined)", () => {
    const m = insertFieldMutation("s", 3, "k", "€ 9,99");
    const field = (
      m as { args: { field: { placeholder: { value?: string } } } }
    ).args.field;
    expect(field.placeholder.value).toBe("€ 9,99");
  });

  it("re-resolves a field by its fresh-read offset (setFieldValue)", () => {
    const m = setFieldValueMutation("s", 12, "€ 19,99");
    expect(m.op).toBe("setFieldValue");
    expect(
      (m as { args: { offset: number; value: string | null } }).args,
    ).toEqual({
      storyId: "s",
      offset: 12,
      value: "€ 19,99",
    });
    // A null clears the resolution (field falls back to its <key> token).
    expect(
      (
        setFieldValueMutation("s", 12, null) as {
          args: { value: string | null };
        }
      ).args.value,
    ).toBeNull();
  });

  it("diffs enumerated fields against resolved values — only changed → write", () => {
    const fields: PlaceholderField[] = [
      { storyId: "s", offset: 0, plugin: FIELD_PLUGIN, key: "a", value: "old" },
      {
        storyId: "s",
        offset: 8,
        plugin: FIELD_PLUGIN,
        key: "b",
        value: "same",
      },
      { storyId: "s", offset: 16, plugin: FIELD_PLUGIN, key: "c", value: null },
    ];
    const resolved = new Map<string, string | null>([
      ["a", "new"], // changed
      ["b", "same"], // unchanged → no write
      // "c" has no resolved value → untouched
    ]);
    const refreshes = diffFields(fields, resolved);
    expect(refreshes.map((r) => r.changed)).toEqual([true, false, false]);
    expect(refreshes[0].next).toBe("new");
    expect(refreshes[2].next).toBeNull();
  });

  it("filters to this plugin's own fields (defence in depth)", () => {
    const fields: PlaceholderField[] = [
      { storyId: "s", offset: 0, plugin: FIELD_PLUGIN, key: "a", value: null },
      {
        storyId: "s",
        offset: 4,
        plugin: "media.paged.other",
        key: "x",
        value: null,
      },
    ];
    expect(ownFields(fields)).toHaveLength(1);
    expect(ownFields(fields)[0].plugin).toBe(FIELD_PLUGIN);
  });
});

describe("data_lower_image_place (D-14 image placement)", () => {
  it("maps ImgFit → the IDML FittingOnEmptyFrame vocabulary", () => {
    expect(idmlFit("fit")).toBe("Proportionally");
    expect(idmlFit("fill")).toBe("FillProportionally");
    expect(idmlFit("crop")).toBe("FitContentToFrame");
  });

  it("resolves a placeable URI from uri/path; null for bytes/assetId/none", () => {
    expect(
      placeableUri({ ref: "uri", uri: "https://x/y.png" } as ImageReference),
    ).toBe("https://x/y.png");
    expect(
      placeableUri({ ref: "path", path: "img/a.jpg" } as ImageReference),
    ).toBe("img/a.jpg");
    expect(
      placeableUri({ ref: "assetId", id: "u1" } as ImageReference),
    ).toBeNull();
    expect(
      placeableUri({ ref: "bytes", bytes: [1, 2] } as ImageReference),
    ).toBeNull();
    expect(placeableUri({ ref: "none" } as ImageReference)).toBeNull();
  });
});
