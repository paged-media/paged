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

// TYPED CORE COMMANDS (DESIGN.md §21.12): every engine content / structure
// op as a `host.objects` command — `core.<op>` — with an argument schema
// GENERATED from the vendored wire (`core-commands.generated.ts`, written by
// scripts/gen-core-commands.mjs). A command:
//
//   - takes its wire args, but an id position also takes an ADR 131
//     ADDRESS (`storyId: "story:u1"`, `elementIds: ["rectangle:u12"]`,
//     `page: "page:#2"`, `tableId: "$h:t"`), resolved here;
//   - is validated against the schema (never coerced), with the wire's
//     required-but-nullable fields filled with null;
//   - plans to ONE mutation (plus a `bindCreated` when it creates), so it
//     joins `host.objects.batch` beside set / create / delete — one undo
//     step — and `handle` names what it created for the batch's later ops
//     (`cell:$h:t/0,1`, `$h:p`);
//   - answers `created[]`: the addresses of what it made, where the engine
//     reports them (minted elements, new pages / layers, named creates).
//
// The guard spec fails a catalog operation that is neither a command here
// nor in CORE_COMMAND_EXCLUSIONS with a reason.

import type {
  ElementId,
  MutationInput,
  MutationOutcome,
  ObjectCommandInfo,
  ObjectErrorCode,
  StructField,
  ValueType,
} from "@paged-media/plugin-api";

import type { CoreObjects } from "./core-objects.js";
import {
  CORE_COMMAND_CREATES,
  CORE_COMMAND_EXCLUSIONS,
  CORE_WIRE_OPS,
  type CoreWireOpRow,
} from "./core-commands.generated.js";
import {
  formatAddress,
  fromElementId,
  parseAddress,
  parseSelector,
} from "./object-address.js";
import { validateValue } from "./object-schema.js";

/** The command id prefix: `core.insertTable`. */
export const CORE_COMMAND_PREFIX = "core.";

export { CORE_COMMAND_CREATES, CORE_COMMAND_EXCLUSIONS };

/** The address a `named` create makes: `template` with each `{path}` read
 *  from the command's arguments, or null when one is missing. */
function namedAddress(
  template: string,
  args: Record<string, unknown>,
): string | null {
  let missing = false;
  const address = template.replace(/\{([\w.]+)\}/g, (_, path: string) => {
    const v = path
      .split(".")
      .reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], args);
    if (typeof v === "string" && v) return v;
    missing = true;
    return "";
  });
  return missing ? null : address;
}

/** The ops that are typed commands, in wire order. */
export const CORE_COMMAND_OPS: readonly string[] = Object.keys(
  CORE_WIRE_OPS,
).filter((op) => !(op in CORE_COMMAND_EXCLUSIONS));

const HANDLE_FIELD: StructField = { kind: "text", optional: true };

const titleOf = (op: string): string => {
  const words = op.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function resultType(op: string): ValueType {
  const c = CORE_COMMAND_CREATES[op];
  const to = !c
    ? "object"
    : c.by === "element"
      ? c.kind === "table"
        ? "table"
        : "item"
      : c.by === "named"
        ? "object"
        : c.by;
  return {
    kind: "struct",
    fields: {
      created: { kind: "list", of: { kind: "ref", to } },
      undoSteps: { kind: "number", integer: true },
    },
  };
}

/** The typed command list (static: it is the vendored wire's). */
export function coreCommandInfos(): ObjectCommandInfo[] {
  return CORE_COMMAND_OPS.map((op) => {
    const row = CORE_WIRE_OPS[op]!;
    const bindable =
      CORE_COMMAND_CREATES[op]?.by === "element" ||
      CORE_COMMAND_CREATES[op]?.by === "page";
    const args: ValueType = bindable
      ? { ...row.args, fields: { ...row.args.fields, handle: HANDLE_FIELD } }
      : row.args;
    return {
      id: `${CORE_COMMAND_PREFIX}${op}`,
      title: titleOf(op),
      owner: "core",
      args,
      result: resultType(op),
    };
  });
}

export const isCoreCommand = (id: string): boolean =>
  id.startsWith(CORE_COMMAND_PREFIX) &&
  CORE_COMMAND_OPS.includes(id.slice(CORE_COMMAND_PREFIX.length));

export class CommandRefusal extends Error {
  constructor(
    readonly code: ObjectErrorCode,
    reason: string,
  ) {
    super(reason);
  }
}

/** A planned command: its mutations, the handle it binds, and how to name
 *  what it created once the batch committed. */
export interface CoreCommandPlan {
  op: string;
  mutations: MutationInput[];
  /** `$h:` name bound after the op, and the SDK kind of what it names. */
  handle: { name: string; kind: string } | null;
  resolve(outcome: MutationOutcome, ctx: ResolveContext): Promise<string[]>;
}

export interface ResolveContext {
  /** Positions of every minted entry, by its handle. */
  minted: NonNullable<Extract<MutationOutcome, { applied: true }>["minted"]>;
  /** Pages / layers the commit created, shared out in op order. */
  take(list: "page" | "layer"): Promise<string | null>;
}

const isOpaque = (t: ValueType): boolean =>
  t.kind === "struct" && Object.keys(t.fields).length === 0;

/** Validate a converted value: null where optional, opaque structs passed
 *  to core, nested structs field by field. */
function check(
  t: StructField | ValueType,
  v: unknown,
  at: string,
): string | null {
  if (v === null || v === undefined)
    return (t as StructField).optional ? null : `${at} is missing`;
  if (t.kind === "ref") {
    return typeof v === "string" || (typeof v === "object" && v !== null)
      ? null
      : `${at} must be a ${t.to} id or address`;
  }
  if (t.kind === "struct") {
    if (isOpaque(t)) return null;
    if (typeof v !== "object" || Array.isArray(v))
      return `${at} must be a record`;
    const rec = v as Record<string, unknown>;
    for (const [k, ft] of Object.entries(t.fields)) {
      const e = check(ft, rec[k], `${at}.${k}`);
      if (e) return e;
    }
    return null;
  }
  if (t.kind === "list") {
    if (!Array.isArray(v)) return `${at} must be a list`;
    for (const [i, item] of v.entries()) {
      const e = check(t.of, item, `${at}[${i}]`);
      if (e) return e;
    }
    return null;
  }
  return validateValue(t, v, undefined, at);
}

export interface CoreCommands {
  list(): ObjectCommandInfo[];
  /** Plan one command. `handles` are the batch's live `$h:` names. */
  plan(
    id: string,
    args: unknown,
    handles: ReadonlySet<string>,
    autoHandle: () => string,
  ): Promise<CoreCommandPlan>;
  /** Taken before the commit. Its answer, given the commit's outcome,
   *  shares out what the commands created that `minted` does not name:
   *  the outcome's `createdPages`, and the layers that are new since the
   *  snapshot. */
  snapshot(
    plans: readonly CoreCommandPlan[],
  ): Promise<(outcome: MutationOutcome) => Promise<ResolveContext["take"]>>;
}

export function createCoreCommands(core: CoreObjects): CoreCommands {
  const list = async (kind: "page" | "layer"): Promise<string[]> =>
    core.query(parseSelector(kind)!.steps);

  /** A string id position: a raw wire id passes; an address becomes its id. */
  async function toId(v: string, at: string): Promise<string> {
    if (v.startsWith("$h:") || v === "$created" || !v.includes(":")) return v;
    const p = parseAddress(v);
    if (!p) return v;
    switch (p.kind) {
      case "handle":
        return `$h:${p.name}`;
      case "pageIndex": {
        const [a] = await core.query([
          { head: { type: "address", address: p }, predicates: [] },
        ]);
        const page = a ? parseAddress(a) : null;
        if (!page || page.kind !== "page")
          throw new CommandRefusal("unknownAddress", `${at}: no page ${v}`);
        return page.id;
      }
      case "storyRange":
      case "field":
        return p.story;
      case "cell":
        return p.table;
      case "onMaster":
      case "doc":
        throw new CommandRefusal(
          "invalidValue",
          `${at}: ${v} is not an id position's object`,
        );
      case "plugin":
        throw new CommandRefusal(
          "invalidValue",
          `${at}: ${v} is a plugin object, not a core one`,
        );
      case "style":
      case "swatch":
      case "gradient":
      case "colorGroup":
      case "numberingList":
      case "condition":
      case "conditionSet":
        return p.name;
      default:
        return (p as { id: string }).id;
    }
  }

  /** An `ElementId` position: an address, a `$h:` handle, or the wire object. */
  async function toElementId(v: unknown, at: string): Promise<ElementId> {
    if (typeof v === "object" && v !== null && "kind" in v && "id" in v)
      return v as ElementId;
    if (typeof v !== "string")
      throw new CommandRefusal(
        "invalidValue",
        `${at} must be an item address (rectangle:<id>, frame:<id>, $h:<name>)`,
      );
    if (v.startsWith("$h:") || v === "$created")
      return { kind: "rectangle", id: v };
    const p = parseAddress(v);
    if (!p)
      throw new CommandRefusal(
        "invalidValue",
        `${at}: "${v}" is not an address`,
      );
    if (p.kind === "handle") return { kind: "rectangle", id: `$h:${p.name}` };
    const id = await core.elementIdOf(p);
    if (!id)
      throw new CommandRefusal(
        "unknownAddress",
        `${at}: ${v} names no page item`,
      );
    return id;
  }

  async function convert(
    field: StructField,
    v: unknown,
    at: string,
  ): Promise<unknown> {
    if (v === null || v === undefined) return v;
    if (field.kind === "ref") {
      if (field.to === "item") return toElementId(v, at);
      return typeof v === "string" ? toId(v, at) : v;
    }
    if (field.kind === "list" && field.of.kind === "ref" && Array.isArray(v)) {
      const of = field.of;
      return Promise.all(
        v.map((x, i) => convert(of as StructField, x, `${at}[${i}]`)),
      );
    }
    return v;
  }

  async function wireArgs(
    op: string,
    row: CoreWireOpRow,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const [k, field] of Object.entries(row.args.fields)) {
      const raw = args[k];
      const v = await convert(field, raw, `${op}.${k}`);
      const why = check(field, v, `${op}.${k}`);
      if (why) throw new CommandRefusal("invalidValue", why);
      if (v === undefined || v === null) {
        if (row.nullFill.includes(k)) out[k] = null;
        else if (v === null && field.optional) out[k] = null;
        continue;
      }
      out[k] = v;
    }
    return out;
  }

  return {
    list: coreCommandInfos,

    async plan(id, rawArgs, handles, autoHandle) {
      const op = id.slice(CORE_COMMAND_PREFIX.length);
      const row = CORE_WIRE_OPS[op];
      if (!row || !CORE_COMMAND_OPS.includes(op))
        throw new CommandRefusal("unknownCommand", `no typed command "${id}"`);
      const args = (rawArgs ?? {}) as Record<string, unknown>;
      if (typeof args !== "object" || Array.isArray(args))
        throw new CommandRefusal(
          "invalidValue",
          `${id}: args must be a record`,
        );
      const creates = CORE_COMMAND_CREATES[op];
      const bindable = creates?.by === "element" || creates?.by === "page";
      for (const k of Object.keys(args)) {
        if (!(k in row.args.fields) && !(k === "handle" && bindable)) {
          throw new CommandRefusal(
            "invalidValue",
            `${id}: no argument "${k}"${k === "handle" ? " (this command creates nothing to bind)" : ""}`,
          );
        }
      }
      const given = args["handle"];
      if (
        given !== undefined &&
        (typeof given !== "string" ||
          !/^[A-Za-z0-9_]+$/.test(given) ||
          handles.has(given))
      ) {
        throw new CommandRefusal(
          "invalidValue",
          `${id}: handle "${String(given)}" is repeated or not [A-Za-z0-9_]+`,
        );
      }
      const wire = await wireArgs(id, row, args);
      const mutations: MutationInput[] = [
        { op, args: wire } as unknown as MutationInput,
      ];
      let handle: CoreCommandPlan["handle"] = null;
      if (bindable) {
        const name = (given as string | undefined) ?? autoHandle();
        mutations.push({ op: "bindCreated", args: { handle: name } });
        handle = { name, kind: creates.by === "page" ? "page" : creates.kind };
      }
      const count =
        op === "duplicateElements"
          ? ((wire["elementIds"] as unknown[] | undefined)?.length ?? 1)
          : 1;
      return {
        op,
        mutations,
        handle,
        async resolve(_outcome, ctx) {
          if (!creates) return [];
          if (creates.by === "named") {
            const a = namedAddress(creates.address, args);
            return a ? [a] : [];
          }
          if (creates.by === "page" || creates.by === "layer") {
            const a = await ctx.take(creates.by);
            return a ? [a] : [];
          }
          const at = ctx.minted.findIndex((m) => m.handle === handle!.name);
          if (at < 0) return [];
          const from = creates.multi ? Math.max(0, at - (count - 1)) : at;
          return ctx.minted
            .slice(from, at + 1)
            .map((m) => fromElementId(m.element));
        },
      };
    },

    async snapshot(plans) {
      // Pages come off the outcome (`createdPages`, in creation order, so
      // each command takes the page it made). Layers are still diffed: the
      // engine does not report the layers a mutation created.
      const layers = plans.some(
        (p) => CORE_COMMAND_CREATES[p.op]?.by === "layer",
      );
      const before = layers ? new Set(await list("layer")) : null;
      return async (outcome) => {
        const fresh = new Map<"page" | "layer", string[]>();
        const pages = outcome.applied ? (outcome.createdPages ?? []) : [];
        fresh.set(
          "page",
          pages.map((id) => formatAddress({ kind: "page", id })),
        );
        if (before)
          fresh.set(
            "layer",
            (await list("layer")).filter((a) => !before.has(a)),
          );
        return async (k) => fresh.get(k)?.shift() ?? null;
      };
    },
  };
}
