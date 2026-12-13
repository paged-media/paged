// Data ADR 570: a refresh is reviewed before it is committed. The review is a
// read; the commit writes what was accepted, keeps what was kept (asked again
// when the source changes) and leaves the rest.

import { describe, expect, it } from "bun:test";

import { refreshReview } from "../refresh-review";
import type { DataEngineLike } from "../engine";

const field = (
  key: string,
  value: string,
  storyId = `textVariable:${key}`,
) => ({
  storyId,
  offset: 0,
  plugin: "media.paged.data",
  key,
  value,
  variable: key,
});

function fixture() {
  const data: Record<string, string> = {
    title: "Brass floor lamp",
    price: "€89.00",
    note: "same",
  };
  const shows: Record<string, string> = {
    title: "Floor lamp",
    price: "€79.00",
    note: "same",
  };
  const status: Record<string, string> = {
    title: "linked",
    price: "overridden",
    note: "linked",
  };
  const written: { key: string; value: string | null }[][] = [];
  const accepted: string[] = [];
  let dirty = 0;
  // The engine's overrides (engine ADR 1387): text kept against the data.
  const overrides = new Map<string, { value: string; source: string }>();
  const state = (id: string) => {
    const o = overrides.get(id);
    if (!o) return null;
    return data[id] === o.source
      ? { state: "applies", value: o.value }
      : { state: "conflict", value: o.value };
  };
  const engine = {
    kept_placement: () => null,
    preview_display: (id: string) => data[id] ?? null,
    refresh_field_values: (ids: string[]) =>
      ids.map((id) =>
        status[id] === "overridden"
          ? { outcome: "kept", binding: id, status: "overridden" }
          : {
              outcome: "value",
              binding: id,
              value: state(id)?.value ?? data[id],
            },
      ),
    set_override_at: (id: string, _r: number, value: string) =>
      overrides.set(id, { value, source: data[id]! }),
    clear_override_at: (id: string) => overrides.delete(id),
    override_state: (id: string) => state(id),
  } as unknown as DataEngineLike;
  const review = refreshReview({
    engine: async () => engine,
    report: () => {},
    fields: async () => Object.keys(shows).map((k) => field(k, shows[k]!)),
    kindOf: () => "variable",
    shownRecord: () => undefined,
    resolveFor: () => null,
    syncStatus: (_e, id) => status[id] ?? null,
    markApplied: async () => {},
    writeFields: async (_s, writes) => {
      written.push(writes.map((w) => ({ key: w.key, value: w.value })));
      for (const w of writes) shows[w.key] = w.value ?? "";
      return writes.length;
    },
    acceptSource: async (id) => {
      accepted.push(id);
      shows[id] = data[id]!;
      return true;
    },
    done: () => {},
    markDirty: () => dirty++,
  });
  return {
    review,
    data,
    shows,
    written,
    accepted,
    overrides,
    dirty: () => dirty,
  };
}

describe("a refresh is reviewed before it is committed [data.bind.sync-review]", () => {
  it("the review lists what would change, and writes nothing", async () => {
    const f = fixture();
    const rows = await f.review.methods.reviewRefresh();
    expect(rows).toEqual([
      {
        binding: "title",
        current: "Floor lamp",
        incoming: "Brass floor lamp",
        status: "linked",
        kept: false,
      },
      {
        binding: "price",
        current: "€79.00",
        incoming: "€89.00",
        status: "overridden",
        kept: false,
      },
    ]);
    expect(f.written).toEqual([]);
  });

  it("accepted values are written in one step; Keep mine is the engine's override", async () => {
    const f = fixture();
    expect(
      await f.review.methods.commitRefresh({ title: "keep", price: "accept" }),
    ).toBe(1);
    // The edited price takes its source again; the title keeps its text,
    // kept by the engine against the data's value.
    expect(f.accepted).toEqual(["price"]);
    expect(f.shows.title).toBe("Floor lamp");
    expect(f.overrides.get("title")).toEqual({
      value: "Floor lamp",
      source: "Brass floor lamp",
    });
    expect(f.dirty()).toBeGreaterThan(0);
    // Kept: the next review says so, a refresh leaves it.
    expect((await f.review.methods.reviewRefresh())?.[0]?.kept).toBe(true);
    expect(await f.review.methods.refreshFields()).toBe(0);
    // The data changes: asked again; the text stays until it is decided.
    f.data.title = "Brass floor lamp, pleated shade";
    const again = (await f.review.methods.reviewRefresh())?.[0];
    expect(again?.kept).toBe(false);
    expect(again?.changedSinceKept).toBe(true);
    expect(await f.review.methods.refreshFields()).toBe(0);
    // Taking the new value drops the override.
    expect(await f.review.methods.commitRefresh({ title: "accept" })).toBe(1);
    expect(f.overrides.has("title")).toBe(false);
    expect(f.shows.title).toBe("Brass floor lamp, pleated shade");
  });

  it("a deferred or unnamed field is left", async () => {
    const f = fixture();
    expect(await f.review.methods.commitRefresh({ title: "defer" })).toBe(0);
    expect(f.written).toEqual([[]]);
    expect(f.overrides.size).toBe(0);
  });
});
