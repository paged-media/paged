// Text kept in one record of what shows many (engine ADR 1387): the selection
// names the thing and its record, keeping or dropping a text makes the output
// again, and a text whose data changed since is an issue at its copy.

import { describe, expect, it } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import { BINDING_KEY, DATA_LABEL_KEY } from "../../../data-host-model/src";
import type { DataEngineLike, KeptConflict } from "../engine";
import { keptTextIssues, keptTexts } from "../kept-texts";

const label = (data: unknown) => [
  {
    key: DATA_LABEL_KEY,
    value: JSON.stringify({ v: 1, pluginVersion: "0", data }),
  },
];
const frame = (id: string, data?: unknown, children: unknown[] = []) => ({
  id: { kind: "textFrame", id },
  ...(data ? { pluginMetadata: label(data) } : {}),
  children,
});

/** A page with a repeated card (its template and two copies) and a table's
 *  frame, and a catalogue of three pages made from page `p1`. */
const TREE = [
  {
    id: { kind: "spread", id: "s1" },
    children: [
      { id: { kind: "group", id: "u4" }, children: [frame("u5")] },
      {
        id: { kind: "group", id: "c0" },
        children: [
          frame("c0a", {
            kind: "repeat",
            layout: "u4",
            record: 0,
            key: { sku: "P-100" },
          }),
        ],
      },
      {
        id: { kind: "group", id: "c1" },
        children: [
          frame("c1a", {
            kind: "repeat",
            layout: "u4",
            record: 1,
            key: { sku: "P-101" },
          }),
        ],
      },
      frame("t1"),
      frame("k2"),
      frame("loose"),
    ],
  },
];
const PAGES = ["p1", "p2", "p3"].map((selfId) => ({
  selfId,
  pluginMetadata: [
    {
      key: BINDING_KEY,
      value: JSON.stringify({
        v: 1,
        pluginVersion: "0",
        data: { catalogue: "p1" },
      }),
    },
  ],
}));

function lane(order: readonly string[] = ["P-100", "P-101"]) {
  const did: string[] = [];
  const engine = {
    layouts: () => [{ group: "u4", query: "lighting", columns: 2 }],
    record_for_key: (_q: string, key: Record<string, unknown>) => {
      const at = order.indexOf(String(key.sku));
      if (at < 0) throw new Error("no record has that key");
      return at;
    },
    shown_record: (name: string, record: number) => {
      if (!["u4", "tab", "p1"].includes(name))
        throw new Error(`no ${name} here`);
      return {
        query: "lighting",
        record,
        key: null,
        named: `sku=${order[record]}`,
        fields: [{ field: "name", data: "Lamp", kept: null }],
      };
    },
    set_override_at: (...a: unknown[]) => void did.push(`keep ${a.join(" ")}`),
    clear_override_at: (...a: unknown[]) => {
      did.push(`drop ${a.join(" ")}`);
      return true;
    },
  } as unknown as DataEngineLike;
  const host = {
    document: {
      tree: async () => TREE,
      collection: async () => PAGES,
      elementGeometry: async (ids: ElementId[]) => [
        { id: ids[0], pageId: ids[0]!.id === "k2" ? "p3" : "other" },
      ],
    },
  } as unknown as BundleHost;
  let refuse: string | null = null;
  const methods = keptTexts({
    host,
    ensureEngine: async () => engine,
    kindOf: (id) => (id === "tab" ? "table" : undefined),
    session: () => ({
      placements: async () => [{ binding: "tab", address: "textFrame:t1" }],
      lowerBinding: async (id) => void did.push(`lower ${id}`),
      repeatWithData: async (o) => {
        did.push(`repeat ${o.group} ${o.columns}`);
        return {
          ok: refuse === null,
          ...(refuse === null ? {} : { error: refuse }),
          copies: 2,
          pages: [],
          removed: { copies: 0, pages: 0 },
          placements: [],
        };
      },
      runCatalogue: async (o) => {
        did.push(`catalogue ${o.page}`);
        return {
          ok: true,
          pages: [],
          instances: 3,
          records: 3,
          undoSteps: 1,
          problems: [],
          message: "",
        };
      },
      flushPersist: async () => void did.push("save"),
    }),
    markDirty: () => void did.push("dirty"),
  });
  return {
    methods,
    did,
    engine,
    host,
    refuse: (why: string) => (refuse = why),
  };
}

const at = (kind: string, id: string) => [{ kind, id } as ElementId];

describe("text kept in one record", () => {
  it("finds what the selection shows and which record", async () => {
    const { methods } = lane();
    const found = async (ids: ElementId[], record?: number) => {
      const s = await methods.shownRecordAt(ids, record);
      return s && [s.kind, s.name, s.record];
    };
    expect(await found(at("group", "c1"))).toEqual(["repeat", "u4", 1]);
    expect(await found(at("textFrame", "c0a"))).toEqual(["repeat", "u4", 0]);
    expect(await found(at("group", "u4"))).toEqual(["repeat", "u4", 0]);
    expect(await found(at("textFrame", "t1"), 1)).toEqual(["table", "tab", 1]);
    expect(await found(at("textFrame", "k2"))).toEqual(["catalogue", "p1", 2]);
    expect(await found(at("textFrame", "loose"))).toBeNull();
    expect(await found([])).toBeNull();
  });

  it("follows a copy's record by its key, not by its number", async () => {
    const { methods } = lane(["P-101", "P-100"]);
    const s = await methods.shownRecordAt(at("group", "c1"));
    expect(s?.record).toBe(0);
    expect(s?.named).toBe("sku=P-101");
    // A copy whose record is gone names none, never a neighbour.
    const gone = lane(["P-100"]);
    expect(await gone.methods.shownRecordAt(at("group", "c1"))).toBeNull();
  });

  it("makes the output again after a text is kept or dropped", async () => {
    const { methods, did } = lane();
    const o = { record: 1, field: "name" };
    await methods.keepShownText({ ...o, name: "u4", value: "Brass" });
    await methods.keepShownText({ ...o, name: "tab", value: null });
    await methods.keepShownText({ ...o, name: "p1", value: "Brass" });
    expect(did).toEqual([
      "keep u4 1 Brass review name",
      "dirty",
      "repeat u4 2",
      "drop tab 1 name",
      "dirty",
      "lower tab",
      "save",
      "keep p1 1 Brass review name",
      "dirty",
      "catalogue p1",
      "save",
    ]);
  });

  it("says why the output could not be made again", async () => {
    const { methods, refuse } = lane();
    refuse("a copy is taller than the page");
    const r = await methods.keepShownText({
      name: "u4",
      record: 0,
      field: "name",
      value: "Long",
    });
    expect(r).toEqual({
      ok: false,
      reason:
        "the output could not be made again: a copy is taller than the page",
    });
  });

  it("lists a text whose data changed since, at its copy", async () => {
    const { engine, host } = lane(["P-101", "P-100"]);
    const conflict = {
      binding: "u4",
      query: "lighting",
      record: 0,
      named: "sku=P-101",
      field: "name",
      value: "Brass",
      source: "Floor lamp",
      now: "Tall lamp",
    } as unknown as KeptConflict;
    expect(await keptTextIssues(engine, host)).toEqual([]);
    const [issue] = await keptTextIssues(
      { ...engine, kept_conflicts: () => [conflict] },
      host,
    );
    expect(issue?.address).toBe("textFrame:c1a");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("sku=P-101");
    expect(issue?.message).toContain("now “Tall lamp”");
  });
});
