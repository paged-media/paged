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

// `host.model` (extensions ADR 1112): paged's object model (engine ADR 1322)
// for plug-ins, answered by the engine's own. Every call is ONE `paged.*`
// script run: the reference becomes an object again (`paged.object`), the
// member is read, written or called exactly as a script does it, and the
// answer comes back as JSON with every object in it as a reference. So there
// is one implementation of the model — the engine's `object_model.js` —
// and this file only writes the call and reads the answer. What it knows of
// the kinds (which member is a collection, which method writes) is the
// generated table (`model-table.generated.ts`, scripts/gen-object-model.mjs).

import type {
  ObjectsSurface,
  PagedClient,
  ModelCollection,
  ModelDocument,
  ModelEveryItem,
  ModelKindName,
  ModelObject,
  ModelOrigin,
  ModelReference,
  ModelSurface,
  ModelUnits,
  ModelValueOptions,
} from "@paged-media/plugin-api";

import { runScriptWithObjects, type ScriptSend } from "./script-bridge.js";
import {
  MODEL_ADDRESS_KINDS,
  MODEL_DEFAULTS,
  MODEL_KINDS,
  MODEL_ORIGINS,
  MODEL_UNITS,
} from "./model-table.generated.js";

/** One `paged.*` script run (the host's `executeScript` loop): what it
 *  printed and how it failed. */
export type ModelRun = (
  source: string,
) => Promise<{ output: readonly string[]; error: string | null }>;

/** The capability gates a call passes first; each throws when it refuses. */
export interface ModelGate {
  read(door: string): void;
  write(door: string): void;
  documents(direction: "open" | "export", door: string): void;
}

/** A call the engine refused: its message, and its `code` when the engine
 *  gave one (`invalidValue`, `noDocumentHost`, …). */
export class ModelError extends Error {
  readonly code: string | null;
  /** The engine's error name (`TypeError`, `Error`, …). */
  readonly engineName: string;
  constructor(message: string, code: string | null, engineName = "Error") {
    super(message);
    this.name = "ModelError";
    this.code = code;
    this.engineName = engineName;
  }
}

/** The line a run prints its answer on. */
const MARK = "paged-model:";

// The script's own helpers: an answer as JSON, every object in it as a
// reference ({ $ref }, a document { $doc }), and a failure with its code.
const HELPERS = `
  const __mark = ${JSON.stringify(MARK)};
  const __out = (v) => {
    if (v === undefined || v === null || typeof v === "function") return null;
    if (typeof v !== "object") return v;
    if (v instanceof paged.Document) return { $doc: v.handle };
    if (Array.isArray(v)) return v.map(__out);
    if (typeof v.address === "string" && typeof v.kind === "string" &&
        v.document instanceof paged.Document) {
      return { $ref: { document: v.document.handle, address: v.address, kind: v.kind } };
    }
    const o = {};
    for (const k of Object.keys(v)) o[k] = __out(v[k]);
    return o;
  };
  const __emit = (v) => { console.log(__mark + JSON.stringify({ value: __out(v) })); };
  const __fail = (e) => {
    const has = e !== null && typeof e === "object";
    console.log(__mark + JSON.stringify({ error: {
      name: has && e.name ? String(e.name) : "Error",
      message: has && e.message !== undefined ? String(e.message) : String(e),
      code: has && e.code !== undefined && e.code !== null ? String(e.code) : null,
    } }));
  };`;

interface Settings {
  units: string;
  origin: string;
  dpi: number;
}

/** The script that evaluates `expr` under `settings` and prints the answer. */
export function modelScript(
  expr: string,
  settings: Settings,
  keep?: readonly string[],
): string {
  return `"use strict";
let __done;
{${HELPERS}
  try {
    paged.units = ${JSON.stringify(settings.units)};
    paged.origin = ${JSON.stringify(settings.origin)};
    paged.dpi = ${JSON.stringify(settings.dpi)};
    ${keep ? `const __keep = new Set(${JSON.stringify(keep)});` : ""}
    const __v = (${expr});
    if (__v !== null && typeof __v === "object" && typeof __v.then === "function") {
      __done = __v.then(__emit, __fail);
    } else {
      __emit(__v);
    }
  } catch (e) {
    __fail(e);
  }
}
__done;
`;
}

/** What a reference is here: a document handle, an address (none for the
 *  document itself) and the model's kind. */
interface Ref {
  document: number;
  address: string | null;
  kind: string;
}

type Predicate = (item: any, index: number) => boolean | Promise<boolean>;

interface CollectionSpec {
  owner: Ref;
  name: string;
  of: string;
  selectors: readonly string[];
  /** `itemByRange(from, to)`s, each the script source of its two ends. */
  ranges?: readonly (readonly [string, string])[];
  predicates: readonly Predicate[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Build `host.model` over a script runner and the bundle's gates. */
export function createModelSurface(deps: {
  run: ModelRun;
  gate: ModelGate;
}): ModelSurface {
  const { run, gate } = deps;
  const settings: Settings = { ...MODEL_DEFAULTS };
  const refs = new WeakMap<object, Ref>();
  const docs = new Map<number, ModelDocument>();

  // ------------------------------------------------------- the engine call
  const refExpr = (r: Ref): string =>
    r.address === null
      ? `paged.object(${JSON.stringify({ document: r.document })})`
      : `paged.object(${JSON.stringify({ document: r.document, address: r.address, kind: r.kind })})`;

  /** A value as script source: an object of the model as itself. */
  const encode = (v: unknown): string => {
    if (v === undefined) return "undefined";
    if (v === null) return "null";
    if (typeof v === "object" || typeof v === "function") {
      const r = refs.get(v as object);
      if (r) return refExpr(r);
    }
    switch (typeof v) {
      case "number":
        return Object.is(v, -0) ? "-0" : String(v);
      case "string":
      case "boolean":
        return JSON.stringify(v);
      case "object":
        if (Array.isArray(v)) return `[${v.map(encode).join(", ")}]`;
        if (ArrayBuffer.isView(v))
          return JSON.stringify(Array.from(v as unknown as ArrayLike<number>));
        return `{${Object.entries(v as Record<string, unknown>)
          .map(([k, x]) => `${JSON.stringify(k)}: ${encode(x)}`)
          .join(", ")}}`;
      default:
        throw new TypeError(
          `host.model: a ${typeof v} cannot be passed to the engine`,
        );
    }
  };

  /** An answer as values here: every reference as its object. */
  const decode = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(decode);
    if (!isRecord(v)) return v;
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === "$doc")
      return documentOf(v["$doc"] as number);
    if (keys.length === 1 && keys[0] === "$ref" && isRecord(v["$ref"])) {
      const r = v["$ref"] as {
        document: number;
        address: string;
        kind: string;
      };
      return objectOf({
        document: r.document,
        address: r.address,
        kind: r.kind,
      });
    }
    return Object.fromEntries(keys.map((k) => [k, decode(v[k])]));
  };

  /** Evaluate `expr` in one run; its answer, or the engine's refusal. */
  const evaluate = async (
    expr: string,
    over?: ModelValueOptions,
    keep?: readonly string[],
  ): Promise<unknown> => {
    const s: Settings = {
      units: over?.units ?? settings.units,
      origin: over?.origin ?? settings.origin,
      dpi: over?.dpi ?? settings.dpi,
    };
    const result = await run(modelScript(expr, s, keep));
    let answer: string | null = null;
    for (const line of result.output) {
      const at = line.indexOf(MARK);
      if (at >= 0 && at <= 8) answer = line.slice(at + MARK.length);
    }
    if (answer === null)
      throw new ModelError(
        result.error ?? "host.model: the engine answered nothing",
        null,
      );
    const parsed = JSON.parse(answer) as {
      value?: unknown;
      error?: { name: string; message: string; code: string | null };
    };
    if (parsed.error) {
      const { name, message, code } = parsed.error;
      const old =
        /paged\.object/.test(message) &&
        /not a (function|callable)/.test(message);
      throw new ModelError(
        old
          ? `${message} (this engine predates paged.object, which host.model needs)`
          : message,
        code,
        name,
      );
    }
    return decode(parsed.value);
  };

  const methodEffect = (kind: string, name: string): "read" | "write" =>
    MODEL_KINDS[kind]?.methods[name] ?? "write";

  // ------------------------------------------------------------ objects
  /** The members every object shares, over its reference expression. */
  const shared = (r: Ref, self: () => object) => ({
    get kind() {
      return r.kind;
    },
    get address() {
      return r.address ?? "doc";
    },
    get document() {
      return documentOf(r.document);
    },
    get isValid() {
      return (async () => {
        gate.read(`model.${r.kind}.isValid`);
        return evaluate(`${refExpr(r)}.isValid`);
      })();
    },
    get properties() {
      return (async () => {
        gate.read(`model.${r.kind}.properties`);
        return evaluate(`${refExpr(r)}.properties`);
      })();
    },
    async get(path: string, options?: ModelValueOptions) {
      gate.read(`model.${r.kind}.get`);
      return evaluate(
        `${refExpr(r)}.get(${encode(String(path))}, ${encode(options)})`,
      );
    },
    async set(path: string, value: unknown, options?: ModelValueOptions) {
      gate.write(`model.${r.kind}.set`);
      await evaluate(
        `${refExpr(r)}.set(${encode(String(path))}, ${encode(value)}, ${encode(options)})`,
      );
    },
    async setProperties(values: Record<string, unknown>) {
      gate.write(`model.${r.kind}.setProperties`);
      await evaluate(`(${refExpr(r)}.properties = ${encode(values)})`);
    },
    equals(other: unknown) {
      const o =
        other !== null && typeof other === "object"
          ? refs.get(other as object)
          : undefined;
      return !!o && o.document === r.document && o.address === r.address;
    },
    toJSON(): ModelReference {
      return r.address === null
        ? { document: r.document }
        : { document: r.document, address: r.address };
    },
    toString() {
      return `[${r.kind} ${r.address ?? r.document}]`;
    },
    [Symbol.for("nodejs.util.inspect.custom")]() {
      return (self() as { toString(): string }).toString();
    },
  });

  /** The kind's collections and methods, from the table. */
  const kindMembers = (r: Ref): PropertyDescriptorMap => {
    const row = MODEL_KINDS[r.kind];
    const out: PropertyDescriptorMap = {};
    if (!row) return out;
    for (const [name, of] of Object.entries(row.collections)) {
      out[name] = {
        enumerable: true,
        get: () =>
          collectionOf({ owner: r, name, of, selectors: [], predicates: [] }),
      };
    }
    for (const name of Object.keys(row.methods)) {
      out[name] = {
        enumerable: false,
        value: async (...args: unknown[]) => {
          if (methodEffect(r.kind, name) === "read")
            gate.read(`model.${r.kind}.${name}`);
          else gate.write(`model.${r.kind}.${name}`);
          return evaluate(
            `${refExpr(r)}[${JSON.stringify(name)}](${args.map(encode).join(", ")})`,
          );
        },
      };
    }
    return out;
  };

  const objectOf = (r: Ref): ModelObject => {
    if (r.address === null || r.address === "doc")
      return documentOf(r.document) as ModelObject;
    const obj: object = {};
    Object.defineProperties(obj, {
      ...Object.getOwnPropertyDescriptors(shared(r, () => obj)),
      ...kindMembers(r),
    });
    refs.set(obj, r);
    return obj as ModelObject;
  };

  const documentOf = (handle: number): ModelDocument => {
    const known = docs.get(handle);
    if (known) return known;
    const r: Ref = { document: handle, address: null, kind: "document" };
    const self = refExpr(r);
    const info = (member: string) => async () => {
      gate.read(`model.document.${member}`);
      return evaluate(`${self}.${member}`);
    };
    const lifecycle = {
      handle,
      get name() {
        return info("name")();
      },
      get path() {
        return info("path")();
      },
      get modified() {
        return info("modified")();
      },
      get pageCount() {
        return info("pageCount")();
      },
      // Engine ADRs 1330, 1331: the host's reports, as plain records.
      get links() {
        return info("links")();
      },
      get fonts() {
        return info("fonts")();
      },
      // Engine ADR 1358: the XML structure. An element is no kind of the
      // table, so it answers as the engine's element reads it (its row).
      get xmlTags() {
        return info("xmlTags")();
      },
      get xmlRoot() {
        return (async () => {
          gate.read("model.document.xmlRoot");
          return evaluate(
            `((e) => e === null ? null : e.read())(${self}.xmlRoot)`,
          );
        })();
      },
      get xmlElements() {
        return (async () => {
          gate.read("model.document.xmlElements");
          return evaluate(`${self}.xmlElements.map((e) => e.read())`);
        })();
      },
      async importXml(source: string, options?: unknown) {
        gate.write("model.document.importXml");
        return evaluate(
          `${self}.importXml(${encode(source)}, ${encode(options)})`,
        );
      },
      async exportXml(path: string, options?: unknown) {
        gate.documents("export", "model.document.exportXml");
        return evaluate(
          `${self}.exportXml(${encode(path)}, ${encode(options)})`,
        );
      },
      async evaluateXPath(expression: string) {
        gate.read("model.document.evaluateXPath");
        return evaluate(
          `${self}.evaluateXPath(${encode(String(expression))})` +
            `.map((h) => typeof h === "object" && h !== null ? h.read() : h)`,
        );
      },
      async save(path?: string) {
        gate.documents("export", "model.document.save");
        return evaluate(`${self}.save(${encode(path)})`);
      },
      async saveCopy(path: string) {
        gate.documents("export", "model.document.saveCopy");
        return evaluate(`${self}.saveCopy(${encode(path)})`);
      },
      async close(options?: { save?: boolean }) {
        gate.documents("open", "model.document.close");
        await evaluate(`${self}.close(${encode(options)})`);
      },
      async export(path: string, options?: unknown) {
        gate.documents("export", "model.document.export");
        return evaluate(`${self}.export(${encode(path)}, ${encode(options)})`);
      },
      async render(path: string, options?: unknown) {
        gate.documents("export", "model.document.render");
        return evaluate(`${self}.render(${encode(path)}, ${encode(options)})`);
      },
      async package(folder: string, options?: unknown) {
        gate.documents("export", "model.document.package");
        return evaluate(
          `${self}.package(${encode(folder)}, ${encode(options)})`,
        );
      },
      async fillTemplate(values: unknown) {
        gate.write("model.document.fillTemplate");
        return evaluate(`${self}.fillTemplate(${encode(values)})`);
      },
      async dataMerge(input: unknown, options?: unknown) {
        gate.write("model.document.dataMerge");
        return evaluate(
          `${self}.dataMerge(${encode(input)}, ${encode(options)})`,
        );
      },
      async dataBindings() {
        gate.read("model.document.dataBindings");
        return evaluate(`${self}.dataBindings()`);
      },
      async dataApply(options?: unknown) {
        gate.write("model.document.dataApply");
        return evaluate(`${self}.dataApply(${encode(options)})`);
      },
      async dataCandidate(options?: unknown) {
        // A candidate reads the document: it writes a copy.
        gate.read("model.document.dataCandidate");
        return evaluate(`${self}.dataCandidate(${encode(options)})`);
      },
      async dataPublish(options?: unknown) {
        gate.write("model.document.dataPublish");
        return evaluate(`${self}.dataPublish(${encode(options)})`);
      },
      async dataOverride(options: unknown) {
        gate.write("model.document.dataOverride");
        return evaluate(`${self}.dataOverride(${encode(options)})`);
      },
      async dataCompose(options: unknown) {
        gate.write("model.document.dataCompose");
        return evaluate(`${self}.dataCompose(${encode(options)})`);
      },
      async preflight(options?: unknown) {
        gate.read("model.document.preflight");
        return evaluate(`${self}.preflight(${encode(options)})`);
      },
      async exportSnippet(items: readonly unknown[], path?: string) {
        gate.read("model.document.exportSnippet");
        const list = items.map((i) =>
          i && typeof i === "object" && "address" in i
            ? (i as { address: unknown }).address
            : i,
        );
        if (path !== undefined)
          gate.documents("export", "model.document.exportSnippet");
        return evaluate(
          `${self}.exportSnippet(${encode(list)}, ${encode(path)})`,
        );
      },
      async placeSnippet(source: unknown, options?: unknown) {
        gate.write("model.document.placeSnippet");
        return evaluate(
          `${self}.placeSnippet(${encode(source)}, ${encode(options)})`,
        );
      },
      async activate() {
        gate.documents("open", "model.document.activate");
        return evaluate(`${self}.activate()`);
      },
      async object(address: string) {
        gate.read("model.document.object");
        return evaluate(`${self}.object(${encode(String(address))})`);
      },
    };
    const doc: object = {};
    Object.defineProperties(doc, {
      ...Object.getOwnPropertyDescriptors(shared(r, () => doc)),
      ...kindMembers(r),
      ...Object.getOwnPropertyDescriptors(lifecycle),
    });
    refs.set(doc, r);
    docs.set(handle, doc as ModelDocument);
    return doc as ModelDocument;
  };

  // -------------------------------------------------------- collections
  const collectionExpr = (c: CollectionSpec, keep: boolean): string =>
    `${refExpr(c.owner)}[${JSON.stringify(c.name)}]` +
    c.selectors.map((s) => `.where(${JSON.stringify(s)})`).join("") +
    (c.ranges ?? []).map(([a, b]) => `.itemByRange(${a}, ${b})`).join("") +
    (keep ? `.where((o) => __keep.has(o.address))` : "");

  /** The items the engine lists, through the predicates (which run here). */
  const listed = async (c: CollectionSpec): Promise<ModelObject[]> => {
    gate.read(`model.${c.owner.kind}.${c.name}`);
    let items = (await evaluate(
      `${collectionExpr(c, false)}.toArray()`,
    )) as ModelObject[];
    for (const p of c.predicates) {
      const kept: ModelObject[] = [];
      for (let i = 0; i < items.length; i++)
        if (await p(items[i], i)) kept.push(items[i]!);
      items = kept;
    }
    return items;
  };

  /** Evaluate `tail` on the collection (`.length`, `.item(2)`, …): with
   *  predicates, on the items they accepted. */
  const onCollection = async (
    c: CollectionSpec,
    tail: string,
    effect: "read" | "write",
    door: string,
    over?: ModelValueOptions,
  ): Promise<unknown> => {
    if (effect === "read") gate.read(door);
    else gate.write(door);
    if (c.predicates.length === 0)
      return evaluate(`${collectionExpr(c, false)}${tail}`, over);
    const keep = (await listed(c)).map((o) => o.address);
    return evaluate(`${collectionExpr(c, true)}${tail}`, over, keep);
  };

  const everyItemOf = (c: CollectionSpec): ModelEveryItem<ModelKindName> => {
    const door = (m: string) => `model.${c.of}.everyItem.${m}`;
    const every = {
      get length() {
        return onCollection(c, ".everyItem().length", "read", door("length"));
      },
      get properties() {
        return onCollection(
          c,
          ".everyItem().properties",
          "read",
          door("properties"),
        );
      },
      get(path: string, options?: ModelValueOptions) {
        return onCollection(
          c,
          `.everyItem().get(${encode(String(path))}, ${encode(options)})`,
          "read",
          door("get"),
        );
      },
      async set(path: string, value: unknown, options?: ModelValueOptions) {
        await onCollection(
          c,
          `.everyItem()[${JSON.stringify(String(path))}] = ${encode(value)}`,
          "write",
          door("set"),
          options,
        );
      },
      async setProperties(values: Record<string, unknown>) {
        await onCollection(
          c,
          `.everyItem().properties = ${encode(values)}`,
          "write",
          door("setProperties"),
        );
      },
      call(method: string, ...args: unknown[]) {
        if (!(method in (MODEL_KINDS[c.of]?.methods ?? {})))
          return Promise.reject(
            new TypeError(`host.model: a ${c.of} has no method ${method}`),
          );
        return onCollection(
          c,
          `.everyItem()[${JSON.stringify(method)}](${args.map(encode).join(", ")})`,
          methodEffect(c.of, method),
          door(method),
        );
      },
      toArray() {
        return onCollection(
          c,
          ".everyItem().toArray()",
          "read",
          door("toArray"),
        );
      },
    };
    return every as unknown as ModelEveryItem<ModelKindName>;
  };

  const collectionOf = (c: CollectionSpec): ModelCollection<ModelKindName> => {
    const door = (m: string) => `model.${c.owner.kind}.${c.name}.${m}`;
    const api = {
      get length() {
        return onCollection(c, ".length", "read", door("length"));
      },
      item(key: number | string) {
        return onCollection(
          c,
          `.item(${encode(typeof key === "number" ? key : String(key))})`,
          "read",
          door("item"),
        );
      },
      itemByName(name: string) {
        return onCollection(
          c,
          `.itemByName(${encode(String(name))})`,
          "read",
          door("itemByName"),
        );
      },
      itemById(id: string) {
        return onCollection(
          c,
          `.itemById(${encode(String(id))})`,
          "read",
          door("itemById"),
        );
      },
      where(filter: string | Predicate) {
        if (typeof filter === "string")
          return collectionOf({ ...c, selectors: [...c.selectors, filter] });
        if (typeof filter === "function")
          return collectionOf({ ...c, predicates: [...c.predicates, filter] });
        throw new TypeError("where(selector | predicate)");
      },
      itemByRange(from: unknown, to: unknown) {
        return collectionOf({
          ...c,
          ranges: [...(c.ranges ?? []), [encode(from), encode(to)] as const],
        });
      },
      async add(properties?: unknown) {
        // Made where the engine's collection makes items: one run, one
        // undo step.
        return onCollection(
          c,
          `.add(${encode(properties)})`,
          "write",
          door("add"),
        );
      },
      everyItem() {
        return everyItemOf(c);
      },
      toArray() {
        return listed(c);
      },
      async map(f: (item: ModelObject, index: number) => unknown) {
        const items = await listed(c);
        const out: unknown[] = [];
        for (let i = 0; i < items.length; i++) out.push(await f(items[i]!, i));
        return out;
      },
      async forEach(f: (item: ModelObject, index: number) => unknown) {
        const items = await listed(c);
        for (let i = 0; i < items.length; i++) await f(items[i]!, i);
      },
      async filter(f: Predicate) {
        const items = await listed(c);
        const out: ModelObject[] = [];
        for (let i = 0; i < items.length; i++)
          if (await f(items[i]!, i)) out.push(items[i]!);
        return out;
      },
      async *[Symbol.asyncIterator]() {
        yield* await listed(c);
      },
      toString() {
        return `[collection ${c.name}]`;
      },
    };
    return new Proxy(api, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^[0-9]+$/.test(prop)) {
          return onCollection(c, `[${prop}]`, "read", door("index"));
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as unknown as ModelCollection<ModelKindName>;
  };

  // ------------------------------------------------------------ the door
  const kindOfAddress = (address: string): string | null => {
    if (address === "doc") return "document";
    const at = address.indexOf(":");
    return at > 0 ? (MODEL_ADDRESS_KINDS[address.slice(0, at)] ?? null) : null;
  };

  return {
    get units() {
      return settings.units as ModelUnits;
    },
    set units(u: ModelUnits) {
      if (!MODEL_UNITS.includes(u))
        throw new TypeError(
          `units: one of ${MODEL_UNITS.join(", ")}, not ${String(u)}`,
        );
      settings.units = u;
    },
    get origin() {
      return settings.origin as ModelOrigin;
    },
    set origin(o: ModelOrigin) {
      if (!MODEL_ORIGINS.includes(o))
        throw new TypeError(
          `origin: ${MODEL_ORIGINS.join(" or ")}, not ${String(o)}`,
        );
      settings.origin = o;
    },
    get dpi() {
      return settings.dpi;
    },
    set dpi(d: number) {
      if (!(typeof d === "number" && d > 0))
        throw new TypeError("dpi: a number above 0");
      settings.dpi = d;
    },
    async activeDocument() {
      gate.read("model.activeDocument");
      return (await evaluate("paged.activeDocument()")) as ModelDocument | null;
    },
    async documents() {
      gate.read("model.documents");
      return (await evaluate("paged.documents()")) as ModelDocument[];
    },
    async open(path, options) {
      gate.documents("open", "model.open");
      return (await evaluate(
        `paged.open(${encode(String(path))}, ${encode(options)})`,
      )) as ModelDocument;
    },
    async create(options) {
      gate.documents("open", "model.create");
      return (await evaluate(
        `paged.create(${encode(options)})`,
      )) as ModelDocument;
    },
    object(reference: ModelReference): ModelObject {
      if (
        !isRecord(reference) ||
        typeof reference.document !== "number" ||
        (reference.address !== undefined &&
          typeof reference.address !== "string")
      )
        throw new TypeError(
          "host.model.object({ document, address?, kind? }): an object's toJSON",
        );
      const address = reference.address ?? null;
      if (address === null || address === "doc")
        return documentOf(reference.document) as ModelObject;
      const kind = reference.kind ?? kindOfAddress(address);
      if (!kind)
        throw new TypeError(
          `host.model.object: no kind of the model has the address ${address}`,
        );
      return objectOf({ document: reference.document, address, kind });
    },
  };
}

/** The budget of a `host.model` run (extensions ADR 1112, amendment of
 *  2026-12-08; engine ADR 1350, amendment 1): no wall clock, the engine's
 *  loop, recursion and stack guards. A call of the model is a host
 *  operation, not a user script: its run is this file's one expression
 *  around one member of the engine's model (a predicate runs here, in the
 *  plug-in's realm), and the deadline could not stop the engine's own work
 *  inside it, only report a write that had committed as a failure. A
 *  script keeps its own budget (`host.runScript`, the editor's console). */
const MODEL_RUN_BUDGET = { wallClockMs: 0 } as const;

/** A bundle host's `host.model`: every call one run of the host-object loop
 *  over the editor's client, a `plugin:` address the run names answered by
 *  the bundle's own (gated) `objects`, under {@link MODEL_RUN_BUDGET}. Each
 *  run acts for the bundle `actsFor`, its id (engine ADR 1343, amendment 1). */
export function bundleHostModel(
  actsFor: string,
  editor: () => { readonly client: PagedClient },
  objects: ObjectsSurface,
  gate: ModelGate,
): ModelSurface {
  const send: ScriptSend = (message) =>
    editor().client.send(
      message as Parameters<PagedClient["send"]>[0],
    ) as ReturnType<ScriptSend>;
  return createModelSurface({
    run: (source) =>
      runScriptWithObjects(send, objects, source, {
        budget: MODEL_RUN_BUDGET,
        actsFor,
      }),
    gate,
  });
}
