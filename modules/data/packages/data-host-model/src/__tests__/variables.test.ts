// The §9.8 visibility variable's typed address. A data set's rows are written
// by the engine's one data set writer (`paged_merge::data_set`, PM-0023 D9;
// engine/core paged-script tests/it/data_set.rs); the bundle hands it where
// each lands, a visibility as its element's typed address.

import { describe, expect, it } from "bun:test";

import { visibilityTarget } from "../index";

describe("§9.8 — the visibility variable", () => {
  it("addresses the bound element by its kind, never by a bare id", () => {
    expect(visibilityTarget("rectangle", "u123")).toEqual({
      kind: "rectangle",
      id: "u123",
    });
    expect(visibilityTarget("group", "u9")).toEqual({
      kind: "group",
      id: "u9",
    });
  });
});
