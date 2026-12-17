#!/usr/bin/env node
// The editor's object-model seam (ADR 323, Wave 2b): the pure halves of
// the schema-driven `PropertyField`, the "Bind to data…" target resolver,
// the declared command args, and the `editor.*` object automation.
//
// The React component and the live registry are covered by the Playwright
// spec `tests/object-model.spec.ts`; everything here is the logic those
// lean on, run without a browser.
//
// Run: `bun test ./scripts/object-model.test.mjs`
// (root `test:object-model` npm script).

import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// House style is extensionless imports (vite); Bun resolves `./foo` to
// `./foo.ts` itself (Node needed a module.registerHooks resolver here).

const here = dirname(fileURLToPath(import.meta.url));
const shell = (p) =>
  pathToFileURL(resolvePath(here, "..", "packages", "shell", "src", p)).href;

const M = await import(shell("catalog/property-field-model.ts"));
const A = await import(shell("demo/object-automation.ts"));

// ───────────────────────────────────────────── widgets per ValueType

test("every ValueType kind maps to a widget", () => {
  const cases = [
    [{ kind: "bool" }, "toggle"],
    [{ kind: "number", unit: "percent" }, "number"],
    [{ kind: "length" }, "length"],
    [{ kind: "color" }, "color"],
    [{ kind: "enum", members: ["a", "b"] }, "select"],
    [{ kind: "text" }, "text"],
    [{ kind: "bounds" }, "bounds"],
    [{ kind: "transform" }, "transform"],
    [{ kind: "ref", to: "style:object" }, "ref"],
    [{ kind: "list", of: { kind: "length" } }, "list"],
    [{ kind: "point" }, "point"],
    [{ kind: "struct", fields: {} }, "json"],
  ];
  for (const [type, widget] of cases) {
    assert.equal(M.widgetFor(type), widget, JSON.stringify(type));
  }
});

test("a text row with presentation options renders as a select; enum members win", () => {
  assert.equal(
    M.widgetFor({ kind: "text" }, { options: [{ value: "x" }] }),
    "select",
  );
  assert.equal(
    M.widgetFor(
      { kind: "text" },
      { options: [{ value: "x" }], style: "segments" },
    ),
    "segments",
  );
  assert.deepEqual(
    M.optionsFor({ kind: "enum", members: ["Solid", "Dashed"] }, undefined).map(
      (o) => o.value,
    ),
    ["Solid", "Dashed"],
  );
});

// ───────────────────────────────────────────── list / struct values (§12.8)

const FILL = {
  kind: "struct",
  fields: {
    color: { kind: "color" },
    tint: { kind: "number", unit: "percent" },
    opacity: { kind: "number", unit: "percent" },
    blendMode: { kind: "enum", members: ["Normal", "Multiply"] },
  },
};
const FILLS = { kind: "list", of: FILL, maxItems: 3 };

test("a list of records is an item editor, a struct with fields shows its fields", () => {
  assert.equal(M.widgetFor(FILLS), "items");
  assert.equal(
    M.widgetFor({ kind: "list", of: { kind: "length" } }),
    "list",
    "scalars stay typed text",
  );
  assert.equal(
    M.widgetFor({ kind: "list", of: { kind: "length" } }, { items: {} }),
    "items",
    "unless presented as items",
  );
  assert.equal(M.widgetFor(FILL), "struct");
  assert.equal(M.widgetFor({ kind: "struct", fields: {} }), "json");
  assert.equal(
    M.widgetFor(
      { kind: "struct", fields: {}, open: true },
      { fields: ["stopColor"] },
    ),
    "struct",
  );
});

test("list edits: add (default item), remove, move, itemSet of a field — validated, never coerced", () => {
  const one = [
    { color: "Color/Red", tint: 100, opacity: 100, blendMode: "Normal" },
  ];
  const added = M.applyValueEdit(one, { edit: "add" }, FILLS);
  assert.equal(added.ok, true);
  assert.deepEqual(added.value[1], {
    color: "Color/Black",
    tint: 0,
    opacity: 0,
    blendMode: "Normal",
  });
  const moved = M.applyValueEdit(
    added.value,
    { edit: "move", from: 1, to: 0 },
    FILLS,
  );
  assert.equal(moved.value[0].color, "Color/Black");
  const set = M.applyValueEdit(
    moved.value,
    { edit: "itemSet", index: 1, field: "tint", value: 40 },
    FILLS,
  );
  assert.equal(set.value[1].tint, 40);
  assert.equal(set.value[1].color, "Color/Red", "the other fields stay");
  assert.equal(
    M.applyValueEdit(
      one,
      { edit: "itemSet", index: 0, field: "tint", value: "40" },
      FILLS,
    ).ok,
    false,
  );
  assert.equal(
    M.applyValueEdit(
      one,
      { edit: "itemSet", index: 0, field: "hue", value: 1 },
      FILLS,
    ).ok,
    false,
  );
  assert.equal(
    M.applyValueEdit(one, { edit: "remove", index: 3 }, FILLS).ok,
    false,
  );
  const removed = M.applyValueEdit(one, { edit: "remove", index: 0 }, FILLS);
  assert.deepEqual(removed.value, []);
  const full = [one[0], one[0], one[0]];
  assert.equal(
    M.applyValueEdit(full, { edit: "add" }, FILLS).ok,
    false,
    "maxItems",
  );
  assert.deepEqual(M.listAffordances(FILLS, 3, true), {
    add: false,
    remove: true,
    reorder: true,
  });
  assert.deepEqual(M.listAffordances(FILLS, 1, true, { remove: false }), {
    add: true,
    remove: false,
    reorder: false,
  });
  assert.deepEqual(M.listAffordances(FILLS, 2, false), {
    add: false,
    remove: false,
    reorder: false,
  });
});

test("a stack lists top-first when reversed, but edits still name value indices", () => {
  const v = ["a", "b", "c"];
  assert.deepEqual(
    M.listItems(v).map((x) => x.index),
    [0, 1, 2],
  );
  assert.deepEqual(
    M.listItems(v, { reversed: true }).map((x) => [x.index, x.item]),
    [
      [2, "c"],
      [1, "b"],
      [0, "a"],
    ],
  );
  assert.equal(
    M.itemTitle({ name: "Shadow" }, 0, { itemLabel: "name" }),
    "Shadow",
  );
  assert.equal(M.itemTitle({}, 1, { itemLabel: "name" }), "#2");
});

test("struct sub-fields follow the presentation; an open struct types its fields off the value", () => {
  assert.deepEqual(
    M.subFieldsOf(FILL, undefined).map((f) => f.field),
    ["color", "tint", "opacity", "blendMode"],
  );
  const two = M.subFieldsOf(FILL, [
    "blendMode",
    { field: "tint", label: "Tint" },
  ]);
  assert.deepEqual(
    two.map((f) => [f.field, f.label, f.type.kind]),
    [
      ["blendMode", "blendMode", "enum"],
      ["tint", "Tint", "number"],
    ],
  );
  // A gradient stop as the catalog may describe it: an open struct.
  const stop = { kind: "struct", fields: {}, open: true };
  const inferred = M.subFieldsOf(stop, ["stopColor", "locationPct"], {
    stopColor: "Color/Red",
    locationPct: 50,
  });
  assert.deepEqual(
    inferred.map((f) => f.type),
    [{ kind: "color" }, { kind: "number", unit: "percent" }],
  );
  const fs = M.applyValueEdit(
    { x: 1 },
    { edit: "fieldSet", field: "x", value: 2 },
    { kind: "struct", fields: { x: { kind: "number" } } },
  );
  assert.deepEqual(fs, { ok: true, value: { x: 2 } });
});

test("a nullable enum row keeps the panel's clear option first; a non-nullable one offers members only", () => {
  const type = { kind: "enum", members: ["Anywhere", "NextPage"] };
  const pres = {
    options: [
      { value: "", label: "[Style default]" },
      { value: "NextPage", label: "On next page" },
    ],
  };
  assert.deepEqual(M.optionsFor(type, pres, true), [
    { value: "", label: "[Style default]" },
    { value: "Anywhere", label: "Anywhere" },
    { value: "NextPage", label: "On next page" },
  ]);
  assert.deepEqual(
    M.optionsFor(type, pres).map((o) => o.value),
    ["Anywhere", "NextPage"],
  );
});

test("a number row the panel names values for is a select; numeric options write numbers, the clear option null", () => {
  const count = { kind: "number", integer: true };
  const pres = {
    options: [
      { value: "", label: "[Style default]" },
      { value: "All" },
      { value: "2" },
    ],
  };
  assert.equal(M.widgetFor(count, pres), "select");
  assert.equal(M.widgetFor(count), "number");
  assert.deepEqual(
    M.optionsFor(count, pres, true).map((o) => o.value),
    ["", "All", "2"],
  );
  assert.deepEqual(
    M.optionsFor(count, pres, false).map((o) => o.value),
    ["All", "2"],
  );
  assert.equal(M.optionValue(count, "2", true), 2);
  assert.equal(M.optionValue(count, "", true), null);
  assert.equal(
    M.optionValue(count, "All", true),
    "All",
    "a keyword is written as picked; the row validates it",
  );
  assert.equal(M.optionValue({ kind: "enum", members: ["A"] }, "", true), null);
  assert.equal(M.optionValue({ kind: "enum", members: ["A"] }, "", false), "");
  assert.equal(
    M.optionValue({ kind: "text" }, "", true),
    "",
    "a text row writes the empty string itself",
  );
});

test("a segmented enum keeps the panel's curated options; a select lists every member", () => {
  const align = {
    kind: "enum",
    members: ["LeftAlign", "CenterAlign", "RightAlign", "ToBindingSide"],
  };
  const pres = {
    style: "segments",
    options: [
      { value: "LeftAlign", label: "L" },
      { value: "CenterAlign" },
      { value: "Gone" },
    ],
  };
  assert.deepEqual(
    M.optionsFor(align, pres).map((o) => o.value),
    ["LeftAlign", "CenterAlign"],
  );
  assert.deepEqual(
    M.optionsFor(align, { options: pres.options }).map((o) => o.value),
    ["LeftAlign", "CenterAlign", "RightAlign", "ToBindingSide"],
  );
});

test("a number row's keywords pass the arg check and text parsing", () => {
  const count = { kind: "number", integer: true, keywords: ["All"] };
  assert.equal(M.parseInput(count, "All").ok, true);
  assert.equal(M.parseInput(count, "Some").ok, false);
});

// ───────────────────────────────────────────── parse + format

test("parseInput coerces text against the type, never silently", () => {
  assert.deepEqual(M.parseInput({ kind: "length" }, "1in"), {
    ok: true,
    value: 72,
  });
  assert.deepEqual(M.parseInput({ kind: "length" }, "12"), {
    ok: true,
    value: 12,
  });
  assert.equal(M.parseInput({ kind: "length" }, "wide").ok, false);
  assert.deepEqual(M.parseInput({ kind: "number", integer: true }, "3"), {
    ok: true,
    value: 3,
  });
  assert.equal(
    M.parseInput({ kind: "number", integer: true }, "3.5").ok,
    false,
  );
  assert.deepEqual(M.parseInput({ kind: "number", unit: "percent" }, "40%"), {
    ok: true,
    value: 40,
  });
  assert.deepEqual(M.parseInput({ kind: "bool" }, "yes"), {
    ok: true,
    value: true,
  });
  assert.deepEqual(M.parseInput({ kind: "bounds" }, "0, 0, 100, 50"), {
    ok: true,
    value: [0, 0, 100, 50],
  });
  assert.equal(M.parseInput({ kind: "bounds" }, "0, 0, 100").ok, false);
  assert.deepEqual(M.parseInput({ kind: "transform" }, "1 0 0 1 10 20"), {
    ok: true,
    value: [1, 0, 0, 1, 10, 20],
  });
  assert.deepEqual(
    M.parseInput({ kind: "list", of: { kind: "length" } }, "4, 2mm"),
    {
      ok: true,
      value: [4, 2 * (72 / 25.4)],
    },
  );
  assert.equal(M.parseInput({ kind: "enum", members: ["a"] }, "b").ok, false);
  assert.deepEqual(M.parseInput({ kind: "text" }, " keep "), {
    ok: true,
    value: " keep ",
  });
});

test("parseInput checks the row's range", () => {
  const r = M.parseInput({ kind: "number", unit: "percent" }, "140", {
    range: { min: 0, max: 100 },
  });
  assert.equal(r.ok, false);
  assert.match(r.reason, /100/);
});

test("formatValue round-trips through parseInput", () => {
  const types = [
    [{ kind: "length" }, 12.5],
    [{ kind: "bounds" }, [1, 2, 3, 4]],
    [{ kind: "transform" }, [1, 0, 0, 1, 5, 6]],
    [{ kind: "list", of: { kind: "number" } }, [1, 2]],
    [{ kind: "bool" }, false],
  ];
  for (const [type, value] of types) {
    const text = M.formatValue(type, value);
    assert.deepEqual(M.parseInput(type, text), { ok: true, value }, `${text}`);
  }
  assert.equal(M.formatValue({ kind: "text" }, null), "");
});

// ───────────────────────────────────────────── reduce over a selection

test("reduceValues: one state per field, never a picked winner", () => {
  const v = (value) => ({ kind: "value", value });
  assert.deepEqual(M.reduceValues([]), { state: "none" });
  assert.deepEqual(M.reduceValues([v(2), v(2)]), { state: "value", value: 2 });
  assert.deepEqual(M.reduceValues([v([1, 2]), v([1, 2])]), {
    state: "value",
    value: [1, 2],
  });
  // Two values that differ: mixed, with how many members disagree (the field
  // states' mixed{count}, the Direct Layout plan's field semantics).
  assert.deepEqual(M.reduceValues([v(2), v(3)]), { state: "mixed", count: 2 });
  assert.deepEqual(M.reduceValues([v(2), { kind: "mixed" }]), {
    state: "mixed",
  });
  assert.deepEqual(M.reduceValues([{ kind: "absent" }, { kind: "absent" }]), {
    state: "absent",
  });
  // An object the path does not apply to beside one it does: mixed, not the one value.
  assert.deepEqual(M.reduceValues([v(2), { kind: "absent" }]), {
    state: "mixed",
  });
  const r = M.reduceValues([
    { kind: "refused", code: "unmapped", reason: "no wire form" },
  ]);
  assert.equal(r.state, "refused");
  assert.equal(r.code, "unmapped");
});

test("setOps writes every selected address in ONE batch", () => {
  assert.deepEqual(
    M.setOps(["rectangle:a", "oval:b"], "frameStrokeWeight", 3),
    [
      {
        op: "set",
        address: "rectangle:a",
        path: "frameStrokeWeight",
        value: 3,
      },
      { op: "set", address: "oval:b", path: "frameStrokeWeight", value: 3 },
    ],
  );
});

test("the binding badge asks the data door for its bindings, never parses labels", async () => {
  const queried = [];
  // The object surface resolves a selector target to the addresses it selects.
  const objects = (answers) => ({
    query: async (selector) => {
      queried.push(selector);
      if (selector === "broken[") throw new Error("bad selector");
      return answers[selector] ?? [];
    },
  });
  const service = (bindings) => ({ bindings: async () => bindings });
  const weight = "frameStrokeWeight";

  // No data door, or one that lists no bindings: nothing is asked.
  assert.equal(
    await M.probeBound(null, objects({}), ["rectangle:u1"], weight),
    false,
  );
  assert.equal(
    await M.probeBound({}, objects({}), ["rectangle:u1"], weight),
    false,
  );
  assert.equal(queried.length, 0, "no data service: nothing asked");

  // A binding whose target IS one of the addresses counts without a query.
  assert.equal(
    await M.probeBound(
      service([{ target: "rectangle:u2", path: weight }]),
      objects({}),
      ["rectangle:u1", "rectangle:u2"],
      weight,
    ),
    true,
  );
  assert.equal(queried.length, 0, "a direct address needs no selector query");

  // A selector target counts when it selects one of the addresses.
  assert.equal(
    await M.probeBound(
      service([{ target: 'frame[name="Hero"]', path: weight }]),
      objects({ 'frame[name="Hero"]': ["rectangle:u1"] }),
      ["rectangle:u1"],
      weight,
    ),
    true,
  );
  assert.deepEqual(queried, ['frame[name="Hero"]']);

  // Another path, another object, or a selector that does not resolve: unbound.
  assert.equal(
    await M.probeBound(
      service([
        { target: "rectangle:u1", path: "frameFillColor" },
        { target: "rectangle:u9", path: weight },
        { target: "broken[", path: weight },
      ]),
      objects({}),
      ["rectangle:u1"],
      weight,
    ),
    false,
  );
  // A data door that fails reads as unbound; no selection is unbound.
  assert.equal(
    await M.probeBound(
      {
        bindings: async () => {
          throw new Error("down");
        },
      },
      objects({}),
      ["rectangle:u1"],
      weight,
    ),
    false,
  );
  assert.equal(
    await M.probeBound(
      service([{ target: "rectangle:u1", path: weight }]),
      objects({}),
      [],
      weight,
    ),
    false,
  );
});

// ───────────────────────────────────────────── Bind to data… target

function fakeObjects(answers) {
  const calls = [];
  return {
    calls,
    async query(selector) {
      calls.push(selector);
      return answers[selector] ?? [];
    },
  };
}

test("bind target: a Name that resolves to exactly this object is the selector", async () => {
  const objects = fakeObjects({ 'frame[name="Hero"]': ["rectangle:u1"] });
  const r = await M.resolveBindTarget(
    {
      objects,
      readName: async () => "Hero",
      readOid: async () => null,
      writeOid: async () => assert.fail("must not mint when the name works"),
      mintOid: () => "x",
    },
    "rectangle:u1",
    { write: true },
  );
  assert.deepEqual(r, {
    selector: 'frame[name="Hero"]',
    via: "name",
    wrote: false,
  });
});

test("bind target: an ambiguous or unmodelled Name falls back to an x-paged:oid label", async () => {
  const objects = fakeObjects({
    'frame[name="Hero"]': ["rectangle:u1", "rectangle:u2"],
  });
  const written = [];
  const r = await M.resolveBindTarget(
    {
      objects,
      readName: async () => "Hero",
      readOid: async () => null,
      writeOid: async (address, envelope) => written.push([address, envelope]),
      mintOid: () => "0f3c",
    },
    "rectangle:u1",
    { write: true },
  );
  assert.deepEqual(r, {
    selector: 'frame[label.x-paged:oid*="\\"oid\\":\\"0f3c\\""]',
    via: "oid",
    wrote: true,
  });
  // The engine gates label values to the `{v, data}` envelope.
  assert.deepEqual(written, [
    ["rectangle:u1", '{"v":1,"data":{"oid":"0f3c"}}'],
  ]);
});

test("bind target: an existing oid is reused, and nothing is written without write:true", async () => {
  const objects = fakeObjects({});
  const r = await M.resolveBindTarget(
    {
      objects,
      readName: async () => null,
      readOid: async () => "abc",
      writeOid: async () => assert.fail("never rewrite an existing oid"),
      mintOid: () => "new",
    },
    "oval:u9",
    { write: true },
  );
  assert.equal(r.selector, 'frame[label.x-paged:oid*="\\"oid\\":\\"abc\\""]');
  assert.equal(r.wrote, false);
  const dry = await M.resolveBindTarget(
    {
      objects,
      readName: async () => null,
      readOid: async () => null,
      writeOid: async () => assert.fail("dry run writes nothing"),
      mintOid: () => "fresh",
    },
    "oval:u9",
    { write: false },
  );
  assert.equal(dry.wrote, false);
  assert.match(dry.selector, /fresh/);
});

test("bind target: a plugin address is its own durable key (ADR 559 §6)", async () => {
  const r = await M.resolveBindTarget(
    {
      objects: fakeObjects({}),
      readName: async () => assert.fail(),
      readOid: async () => assert.fail(),
      writeOid: async () => assert.fail(),
      mintOid: () => "x",
    },
    "plugin:media.paged.image/layer/L7",
    { write: true },
  );
  assert.deepEqual(r, {
    selector: "plugin:media.paged.image/layer/L7",
    via: "plugin",
    wrote: false,
  });
});

test("checkArgs holds a payload to a declared struct", () => {
  const args = {
    kind: "struct",
    fields: {
      selector: { kind: "text" },
      path: { kind: "text" },
      schema: { kind: "text", multiline: true },
    },
  };
  const good = {
    selector: 'frame[name="a"]',
    path: "frameStrokeWeight",
    schema: "{}",
  };
  assert.equal(M.checkArgs(args, good), null);
  assert.match(M.checkArgs(args, { ...good, path: 3 }), /path/);
  assert.match(M.checkArgs(args, { selector: "x" }), /missing/);
  assert.match(M.checkArgs(args, { ...good, extra: 1 }), /extra/);
});

// ───────────────────────────────────────────── editor.* automation

function fakeRegistry() {
  const log = [];
  return {
    log,
    async query(selector) {
      log.push(["query", selector]);
      return ["rectangle:u1"];
    },
    async get(address, path) {
      log.push(["get", address, path]);
      if (path === "nope")
        return { kind: "refused", code: "unknownPath", reason: "no nope" };
      return { kind: "value", value: 4 };
    },
    async set(address, path, value) {
      log.push(["set", address, path, value]);
      if (value === "bad")
        return {
          applied: false,
          undoSteps: 0,
          code: "invalidValue",
          reason: "bad value",
        };
      return { applied: true, undoSteps: 1 };
    },
    async batch(ops) {
      log.push(["batch", ops.length]);
      return {
        applied: false,
        undoSteps: 0,
        code: "readOnly",
        reason: "ro",
        index: 1,
      };
    },
    async schema(a) {
      log.push(["schema", a]);
      return [{ path: "frameStrokeWeight", type: { kind: "length" } }];
    },
  };
}

test("editor.* object calls go straight to host.objects", async () => {
  const objects = fakeRegistry();
  const api = A.buildObjectAutomation(() => objects);
  assert.deepEqual(await api.query("frame"), ["rectangle:u1"]);
  assert.deepEqual(await api.get("rectangle:u1", "frameStrokeWeight"), {
    kind: "value",
    value: 4,
  });
  assert.deepEqual(await api.set("rectangle:u1", "frameStrokeWeight", 2), {
    applied: true,
    undoSteps: 1,
  });
  assert.equal((await api.schema("rectangle:u1"))[0].path, "frameStrokeWeight");
});

test("editor.* surfaces refusals as errors carrying the code; batch returns its result", async () => {
  const api = A.buildObjectAutomation(() => fakeRegistry());
  await assert.rejects(
    api.get("rectangle:u1", "nope"),
    (e) => e.code === "unknownPath" && /no nope/.test(e.message),
  );
  await assert.rejects(
    api.set("rectangle:u1", "frameStrokeWeight", "bad"),
    (e) => e.code === "invalidValue",
  );
  const r = await api.batch([{ op: "set", address: "a", path: "p", value: 1 }]);
  assert.equal(r.applied, false);
  assert.equal(r.index, 1);
});

test("editor.* without a registry refuses with a code", async () => {
  const api = A.buildObjectAutomation(() => null);
  await assert.rejects(api.query("frame"), (e) => e.code === "unavailable");
});

// ───────────────────────────────────────────── declared command args

const { createCommandRegistry } = await import(shell("registries/command.ts"));

test("the command registry declares no args of its own: a command's payload is its contribution's", () => {
  const reg = createCommandRegistry(() => null);
  assert.equal(reg.argsOf("media.paged.data.bindProperty"), undefined);
  assert.equal(reg.argsOf("paged.view.zoomIn"), undefined);
});

test("a contribution's own args are checked too; untyped commands still take anything", async () => {
  const reg = createCommandRegistry(() => null);
  reg.register({
    id: "acme.typed",
    title: "T",
    args: { kind: "struct", fields: { n: { kind: "number" } } },
    handler: (_p, a) => a,
  });
  reg.register({ id: "acme.untyped", title: "U", handler: (_p, a) => a });
  await assert.rejects(
    reg.invoke("acme.typed", { n: "1" }),
    /invalidValue: acme.typed/,
  );
  assert.deepEqual(await reg.invoke("acme.typed", { n: 1 }), { n: 1 });
  assert.equal(await reg.invoke("acme.untyped", "anything"), "anything");
});

// ───────────────────────────────────────────── panel migration

const { asPropertyFields, PAGED_INPUT_PROPERTY } = await import(
  shell("catalog/property-field-migrate.ts")
);

test("asPropertyFields rewrites selection-bound leaves into schema-driven fields", () => {
  const sel = (path, scope) => ({
    value: { kind: "selectionProperty", path, ...(scope ? { scope } : {}) },
  });
  const panel = {
    catalogId: "paged.layout.section",
    props: { title: "Stroke" },
    bindings: {},
    children: [
      {
        catalogId: "paged.input.length",
        props: { label: "Weight", icon: "ui-size" },
        bindings: sel("frameStrokeWeight", "element"),
      },
      {
        catalogId: "paged.input.toggle-group",
        props: { label: "Cap", options: [{ value: "ButtEndCap", label: "-" }] },
        bindings: sel("frameStrokeEndCap"),
      },
      {
        catalogId: "paged.input.select",
        props: { label: "Type", options: [] },
        bindings: sel("frameStrokeType"),
      },
      {
        catalogId: "paged.input.numeric-scrub",
        props: { seam: true, placeholder: "dash" },
        bindings: {},
      },
      {
        catalogId: "paged.input.select",
        props: { label: "Start", seam: true },
        bindings: sel("frameStrokeStartArrowhead"),
      },
    ],
  };
  const out = asPropertyFields(panel);
  assert.equal(out.catalogId, "paged.layout.section");
  const [w, cap, type, dash, start] = out.children;
  assert.equal(w.catalogId, PAGED_INPUT_PROPERTY);
  assert.deepEqual(w.props, {
    label: "Weight",
    icon: "ui-size",
    path: "frameStrokeWeight",
    scope: "element",
  });
  assert.deepEqual(w.bindings, {});
  assert.equal(cap.props.style, "segments");
  assert.equal(cap.props.options.length, 1);
  assert.equal(type.props.style, "select");
  assert.deepEqual(dash, panel.children[3], "seams stay as they are");
  assert.deepEqual(start, panel.children[4], "a seamed binding stays seamed");
});

// ───────────────────────────────────────────── the shared registry

// The app keeps ONE object registry per editor, in the editor's scope
// (`apps/canvas/src/document/object-model.ts`, `EDITOR_OBJECTS`); it is what the
// app injects into every bundle host. Prove it routes: a bundle host built
// with it reports `objects.shared@1`, a kind the bundle contributes is
// visible through the APP's registry (and so to every panel field), and
// its command is invokable from there.
const APP = pathToFileURL(
  resolvePath(
    here,
    "..",
    "apps",
    "canvas",
    "src",
    "document",
    "object-model.ts",
  ),
).href;
const { editorObjectsOf } = await import(APP);
const { createEditorScope } = await import(shell("state/editor-scope.tsx"));
const editorScope = createEditorScope();
const { registry: objectRegistry, model: editorObjectModel } =
  editorObjectsOf(editorScope);
// The SDK's source entry (its package `exports`): `dist/` exists only
// after the SDK's own build, which no editor job runs.
const { createBundleHost } = await import(
  pathToFileURL(
    resolvePath(
      here,
      "..",
      "apps",
      "canvas",
      "node_modules",
      "@paged-media",
      "plugin-sdk",
      "src",
      "index.ts",
    ),
  ).href
);

test("the app registry is shared: a bundle's kinds and commands appear in it", async () => {
  const manifest = {
    id: "acme.om",
    name: "om test",
    version: "0.0.0",
    apiVersion: "^0.2.0",
    capabilities: { document: { read: "broad", write: "broad" } },
    contributes: {
      objectModel: {
        kinds: [
          {
            kind: "thing",
            title: "Thing",
            schema: [{ path: "size", type: { kind: "length" } }],
          },
        ],
        commands: [
          {
            id: "acme.om.ping",
            title: "Ping",
            args: { kind: "struct", fields: { n: { kind: "number" } } },
          },
        ],
      },
    },
  };
  // A bare editor: the host probes optional members at construction.
  const handle = createBundleHost(() => ({}), manifest, {
    objects: objectRegistry,
  });
  assert.equal(handle.host.supports("objects.shared@1"), true);
  const reg = handle.host.contribute.objectModel({
    kinds: [
      {
        kind: "thing",
        title: "Thing",
        schema: [{ path: "size", type: { kind: "length" } }],
        hostOf: () => null,
        list: () => ["plugin:acme.om/thing/a"],
        get: () => ({ kind: "value", value: 7 }),
      },
    ],
    commands: [
      {
        id: "acme.om.ping",
        title: "Ping",
        args: { kind: "struct", fields: { n: { kind: "number" } } },
        handler: (_c, a) => a.n + 1,
      },
    ],
  });
  const kinds = await editorObjectModel.objects.kinds();
  assert.ok(
    kinds.some((k) => k.kind === "plugin:acme.om/thing"),
    JSON.stringify(kinds.map((k) => k.kind)),
  );
  assert.deepEqual(
    await editorObjectModel.objects.get("plugin:acme.om/thing/a", "size"),
    { kind: "value", value: 7 },
  );
  assert.equal(
    await editorObjectModel.objects.invoke("acme.om.ping", { n: 1 }),
    2,
  );
  assert.equal(
    (await editorObjectModel.objects.schema("plugin:acme.om/thing/a"))[0].path,
    "size",
  );
  reg.dispose();
  handle.dispose();
});

test("the app model maps selections to canonical addresses; no catalog row is inferred", () => {
  assert.equal(
    editorObjectModel.addressOf({ kind: "rectangle", id: "u12" }),
    "rectangle:u12",
  );
  assert.equal(
    editorObjectModel.addressOf({
      kind: "storyRange",
      id: { story_id: "u9", start: 0, end: 4 },
    }),
    "storyRange:u9@0..4",
  );
  // Core's catalog types every path now, the read-only table counts
  // included, so no core row is flagged as inferred any more.
  assert.equal(
    editorObjectModel.isInferred({
      path: "layerVisible",
      type: { kind: "bool" },
    }),
    false,
  );
  assert.equal(
    editorObjectModel.isInferred({
      path: "tableRowCount",
      type: { kind: "number" },
    }),
    false,
  );
  assert.equal(
    editorObjectModel.isInferred({
      path: "frameStrokeWeight",
      type: { kind: "length" },
    }),
    false,
  );
  assert.equal(
    editorObjectModel.isInferred({
      addressKind: "plugin:x/y",
      path: "tableRowCount",
      type: { kind: "number" },
    }),
    false,
  );
  assert.equal(editorObjectModel.wireOf("frameStrokeWeight"), "length");
  assert.equal(editorObjectModel.wireOf("framePath"), null);
});

// ───────────────────────────────────────────── panel migration (Wave 6)

test("a collection select migrates to a schema field that keeps its collection", () => {
  const out = asPropertyFields({
    catalogId: "paged.input.collection-select",
    props: { label: "Fill", collectionName: "swatches", valueType: "colorRef" },
    bindings: {
      value: {
        kind: "selectionProperty",
        scope: "element",
        path: "frameFillColor",
      },
    },
  });
  assert.equal(out.catalogId, PAGED_INPUT_PROPERTY);
  assert.equal(out.props.style, "collection");
  assert.equal(out.props.collectionName, "swatches");
  assert.equal(out.props.path, "frameFillColor");
  // The row's TYPE still decides: a colour / ref / text row over a named
  // collection is a collection select; anything else keeps its widget.
  const pres = { style: "collection", collection: "swatches" };
  assert.equal(M.widgetFor({ kind: "color" }, pres), "collection");
  assert.equal(
    M.widgetFor({ kind: "ref", to: "style:character" }, pres),
    "collection",
  );
  assert.equal(M.widgetFor({ kind: "length" }, pres), "length");
  assert.equal(
    M.widgetFor({ kind: "color" }, { style: "collection" }),
    "color",
    "no collection named",
  );
});

test("the app model maps table cells and tables to addresses and back (story remembered)", () => {
  const cell = {
    kind: "tableCell",
    id: { story_id: "u9", table_id: "t1", row: 2, col: 3 },
  };
  const address = editorObjectModel.addressOf(cell);
  assert.equal(address, "cell:t1/2,3");
  assert.deepEqual(editorObjectModel.elementIdOf(address), cell);
  assert.deepEqual(editorObjectModel.elementIdOf("table:t1"), {
    kind: "table",
    id: { story_id: "u9", table_id: "t1" },
  });
  assert.deepEqual(editorObjectModel.elementIdOf("rectangle:u12"), {
    kind: "rectangle",
    id: "u12",
  });
  assert.equal(editorObjectModel.elementIdOf("cell:unknown/0,0"), null);
  // The inset rows write lengths (the SDK catalog types them so since 0.2.43).
  assert.equal(editorObjectModel.wireOf("cellInsetTop"), "length");
});

test("cell / table schema rows route through the app's table seam", async () => {
  const rows = await editorObjectModel.objects.schema("cell:t1/0,0");
  const inset = rows.find((r) => r.path === "cellInsetTop");
  assert.deepEqual(inset?.type, { kind: "length" });
  assert.ok(rows.some((r) => r.path === "cellFillColor"));
  assert.ok(
    (await editorObjectModel.objects.schema("table:t1")).some(
      (r) => r.path === "appliedTableStyle",
    ),
  );
});

test("layer addresses are core's grammar: the self id runs to the end, unescaped (ADR 131)", async () => {
  const { layerAddress } = await import(APP);
  assert.equal(layerAddress("u0"), "layer:u0");
  // `<rest>` runs to the end of the address, so a self id with a slash
  // needs no escaping (protocol 71); `%` escapes only before a delimiter.
  assert.equal(layerAddress("Layer/u0"), "layer:Layer/u0");
});

const ALIGN = await import(
  pathToFileURL(
    resolvePath(
      here,
      "..",
      "apps",
      "canvas",
      "src",
      "commands",
      "align-plan.ts",
    ),
  ).href
);

const box = (address, b) => ({
  address,
  box: b,
  pageId: "p1",
  spreadId: "s1",
  composed: null,
});

test("align plans spread-space moves on transformed boxes, already-aligned skipped", () => {
  const e = [
    box("rectangle:a", [0, 0, 10, 10]),
    box("rectangle:b", [20, 30, 40, 50]),
  ];
  assert.deepEqual(ALIGN.planAlign({ kind: "left" }, e), [
    { address: "rectangle:b", delta: [-30, 0] },
  ]);
  assert.deepEqual(ALIGN.planAlign({ kind: "bottom" }, e), [
    { address: "rectangle:a", delta: [0, 30] },
  ]);
  assert.deepEqual(
    ALIGN.planAlign({ kind: "left" }, e.slice(0, 1)),
    [],
    "align to the selection needs two objects",
  );
  // The move is written through frameTransform, composed onto the
  // object's own transform.
  assert.deepEqual(ALIGN.alignOps(ALIGN.planAlign({ kind: "left" }, e), e), [
    {
      op: "set",
      address: "rectangle:b",
      path: "frameTransform",
      value: [1, 0, 0, 1, -30, 0],
    },
  ]);
});

test("distribute spaces centres evenly and needs three objects", () => {
  const e = [
    box("a", [0, 0, 10, 10]),
    box("c", [0, 90, 10, 100]),
    box("b", [0, 10, 10, 20]),
  ];
  assert.deepEqual(ALIGN.planAlign({ kind: "distributeH" }, e), [
    { address: "b", delta: [35, 0] },
  ]);
  assert.deepEqual(ALIGN.planAlign({ kind: "distributeV" }, e.slice(0, 2)), []);
});

test("runAlign reads, plans and commits ONE batch; declared args check", async () => {
  const batches = [];
  const deps = {
    targets: async () => [
      box("rectangle:a", [0, 0, 10, 10]),
      box("rectangle:b", [20, 30, 40, 50]),
    ],
    pages: async () => [],
    batch: async (ops) => {
      batches.push(ops);
      return { applied: true, undoSteps: 1 };
    },
  };
  const r = await ALIGN.runAlign(deps, {
    kind: "top",
    targets: ["rectangle:a", "rectangle:b"],
  });
  assert.deepEqual(r, { applied: true, undoSteps: 1 });
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0][0].value, [1, 0, 0, 1, 0, -20]);
  assert.equal(
    M.checkArgs(ALIGN.ALIGN_ARGS, { kind: "left", targets: ["rectangle:a"] }),
    null,
  );
  assert.equal(
    M.checkArgs(ALIGN.ALIGN_ARGS, {
      kind: "spaceH",
      targets: ["rectangle:a"],
      to: "margins",
      spacing: 6,
    }),
    null,
  );
  assert.match(
    M.checkArgs(ALIGN.ALIGN_ARGS, { kind: "sideways", targets: [] }),
    /must be one of/,
  );
});

// ADR 323 §4 — plugin property rows: "Bind to data…" on a plugin object
// gets a DURABLE selector (a plugin address is a session handle).
test("scopedBindTarget: a declared selector, narrowed with :nth; else the host's durable target > kind", async () => {
  const L = "plugin:acme.img/layer";
  const table = {
    [`${L}[name="Badge"]`]: [`${L}/f1/2`],
    [`${L}`]: [`${L}/f1/1`, `${L}/f1/2`],
    [`frame[name="Hero"] > ${L}`]: [`${L}/f1/1`, `${L}/f1/2`],
  };
  const objects = { query: async (s) => table[s] ?? [] };
  // The declared selector selects exactly the object.
  assert.equal(
    await M.scopedBindTarget(
      objects,
      `${L}/f1/2`,
      { selector: `${L}[name="Badge"]` },
      null,
    ),
    `${L}[name="Badge"]`,
  );
  // It selects several: narrowed with :nth.
  assert.equal(
    await M.scopedBindTarget(objects, `${L}/f1/2`, { selector: L }, null),
    `${L}:nth(2)`,
  );
  // Through the selected host (the core resolver supplies its durable selector).
  let asked = null;
  const host = async (h) => (
    (asked = h.address),
    { selector: 'frame[name="Hero"]', wrote: false }
  );
  assert.equal(
    await M.scopedBindTarget(
      objects,
      `${L}/f1/1`,
      { host: { address: "rectangle:f1", element: null }, kind: L },
      host,
    ),
    `frame[name="Hero"] > ${L}:nth(1)`,
  );
  assert.equal(asked, "rectangle:f1");
  // A dry run that cannot resolve yet keeps the shape it will store.
  const none = { query: async () => [] };
  assert.equal(
    await M.scopedBindTarget(
      none,
      `${L}/f1/1`,
      { host: { address: "rectangle:f1", element: null }, kind: L },
      host,
    ),
    `frame[name="Hero"] > ${L}`,
  );
  // Nothing to go on: the caller falls back.
  assert.equal(
    await M.scopedBindTarget(none, `${L}/f1/1`, { selector: L }, host),
    null,
  );
});
