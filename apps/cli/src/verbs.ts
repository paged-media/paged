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

// THE VERB TABLE. `--help`, argument checking and the cli_surface spec are
// all generated from it: a verb exists iff it has a row here.

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type {
  ObjectCommandInfo,
  ObjectOp,
  ObjectWriteResult,
  ValueType,
} from "@paged-media/plugin-api";
import {
  checkMlRequest,
  normalizeAddress,
  parseSelector,
} from "@paged-media/plugin-sdk";

import { AI_OPTIONS, parsePageSize, runAiVerb } from "./ai";
import {
  flagBool,
  flagList,
  flagNumber,
  flagStr,
  type OptionSpec,
  type ParsedArgs,
} from "./args";
import {
  applyBindings,
  loadRecords,
  mergeOnce,
  planBatch,
  readBindings,
  requireData,
  selectRecords,
  undoMerge,
  type MergeFlags,
  type MergeResult,
} from "./data";
import { BIN, CliError, EXIT } from "./errors";
import { cliMlBackend, decodePng, encodePng, mlHostUrl } from "./ml";
import {
  baseName,
  openSession,
  writeOutput,
  type CliSession,
  type SessionOptions,
} from "./session";
import { withModuleContentDrawn } from "./module-content";
import { parsePluginSelection } from "./plugins";
import { exporterArgs, pdfCommand, typedPdf } from "./pdf";
import { describeType, parseCliValue } from "./values";
import { defaultLibrary } from "./mcp/library";
import { LocalHost } from "./mcp/host";
import { serveStdio } from "./mcp/protocol";
import { packageVerb, preflight } from "./publish";
import { template } from "./template";

export interface VerbContext {
  args: ParsedArgs;
  cwd: string;
  session(doc: string | null): Promise<CliSession>;
  /** A second, independent session (a verb that compares two documents);
   *  disposed with the run. */
  freshSession?(doc: string | null): Promise<CliSession>;
}

export interface VerbResult {
  /** The JSON printed on stdout. */
  json: unknown;
  /** The `--format text` rendering (default: indented JSON). */
  text?: string;
  /** Exit code (default 0). */
  exit?: number;
  /** The verb wrote its own output (`mcp` speaks JSON-RPC on stdout):
   *  print nothing. */
  silent?: boolean;
}

export interface Verb {
  name: string;
  /** Positionals, `<required>` / `[optional]`. */
  usage: string;
  summary: string;
  min: number;
  max: number;
  options: readonly OptionSpec[];
  /** `host.objects` members this verb reaches (cli_surface spec). */
  reaches: readonly string[];
  run(ctx: VerbContext): Promise<VerbResult>;
}

// ------------------------------------------------------------- options

const OUT: OptionSpec = {
  name: "out",
  short: "o",
  value: "file",
  help: "write the result here (format from the extension: .paged, .idml, .pdf)",
};
const NO_SAVE: OptionSpec = {
  name: "no-save",
  help: "apply the change but write nothing (a dry run)",
};
const JSON_VALUE: OptionSpec = {
  name: "json",
  help: "parse <value> as JSON instead of through the path's schema",
};
const LABEL: OptionSpec = {
  name: "label",
  value: "text",
  help: "undo label for the write",
};

/** Options every verb accepts (session + output). */
export const GLOBAL_OPTIONS: readonly OptionSpec[] = [
  {
    name: "plugins",
    value: "a,b|auto",
    help: "load these plugin bundles (package names or paths); `auto` discovers the ones installed in the current directory. A bundle is code that runs with your rights: none loads unless named here or in PAGED_PLUGINS",
  },
  {
    name: "no-plugins",
    help: "load no plugin bundles (core objects only; the default, and it overrides PAGED_PLUGINS)",
  },
  {
    name: "debug",
    help: "report an unexpected failure with its stack trace (also PAGED_DEBUG=1)",
  },
  {
    name: "font",
    value: "file.ttf",
    help: "fallback face for text no registered font answers for (default: the bundled Inter)",
  },
  {
    name: "no-default-font",
    help: "no fallback face: text no font answers for is not set (to see what a document is missing)",
  },
  {
    name: "cmyk-profile",
    value: "file.icc",
    help: "CMYK working space and PDF/X output intent (an ICC file)",
  },
  {
    name: "engine-from",
    value: "dir",
    help: "resolve the engine (@paged-media/paged) from this directory",
  },
  {
    name: "ml-host",
    value: "url",
    help: "the local image model host (paged-ml-host; default PAGED_ML_HOST_URL or http://127.0.0.1:7861)",
  },
  { name: "text", help: "human-readable output instead of JSON" },
  { name: "help", short: "h", help: "show help" },
];
/** `--format text|json` — on every verb whose `--format` is not a file format. */
const OUTPUT_FORMAT: OptionSpec = {
  name: "format",
  value: "json|text",
  help: "output style (default json)",
};

const MERGE_OPTIONS: readonly OptionSpec[] = [
  {
    name: "data",
    value: "x.csv",
    help: "the records (CSV/TSV/JSON/Parquet/XLSX through paged.data)",
  },
  {
    name: "query",
    value: "sql",
    help: 'select the records (default SELECT * FROM "data")',
  },
];

// --------------------------------------------------------------- helpers

/** Values for JSON: Uint8Array → { bytes: n } (never dump binary). */
function plain(v: unknown): unknown {
  if (v instanceof Uint8Array) return { bytes: v.byteLength };
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

/** An address, or every address a selector matches (in order). */
async function targets(
  s: CliSession,
  addrOrSelector: string,
): Promise<string[]> {
  if (normalizeAddress(addrOrSelector)) return [addrOrSelector];
  if (!parseSelector(addrOrSelector))
    throw new CliError(
      EXIT.usage,
      `"${addrOrSelector}" is neither an address nor a selector`,
    );
  return s.h.objects.query(addrOrSelector);
}

const writeExit = (r: ObjectWriteResult): number =>
  r.applied ? EXIT.ok : EXIT.failed;

async function saveIfAsked(
  s: CliSession,
  a: ParsedArgs,
  applied: boolean,
): Promise<unknown> {
  if (!applied || flagBool(a, "no-save")) return null;
  return s.save(flagStr(a, "out"));
}

const kv = (rows: Array<[string, unknown]>): string =>
  rows
    .map(
      ([k, v]) =>
        `${k}: ${typeof v === "string" ? v : JSON.stringify(plain(v))}`,
    )
    .join("\n");

// ----------------------------------------------------------------- verbs

const get: Verb = {
  name: "get",
  usage: "<doc> <address|selector> [path]",
  summary:
    "read one property, or every property of an object (all matches of a selector); heavy rows (pixels, story text) only with --content",
  min: 2,
  max: 3,
  options: [
    {
      name: "content",
      help: "without [path]: also read heavy rows and content (skipped by default)",
    },
    OUTPUT_FORMAT,
  ],
  reaches: ["get", "getAll", "query"],
  async run({ args, session }) {
    const [doc, target, path] = args.positionals as [
      string,
      string,
      string | undefined,
    ];
    const s = await session(doc);
    const list = await targets(s, target);
    const results: Array<Record<string, unknown>> = [];
    let refused = false;
    for (const address of list) {
      if (path !== undefined) {
        const v = await s.h.objects.get(address, path);
        if (v.kind === "refused") refused = true;
        results.push({
          address,
          path,
          ...(v.kind === "value" ? { value: plain(v.value) } : { result: v }),
        });
      } else {
        const all = await s.h.objects.getAll(
          address,
          flagBool(args, "content") ? { content: true } : undefined,
        );
        const values: Record<string, unknown> = {};
        const unavailable: Record<string, unknown> = {};
        for (const [p, v] of Object.entries(all)) {
          if (v.kind === "value") values[p] = plain(v.value);
          else
            unavailable[p] =
              v.kind === "refused" ? `${v.code}: ${v.reason}` : v.kind;
        }
        if (Object.keys(values).length === 0 && Object.keys(all).length === 0) {
          refused = true;
          results.push({
            address,
            result: {
              kind: "refused",
              code: "unknownAddress",
              reason: "no schema rows for this address",
            },
          });
        } else
          results.push({
            address,
            values,
            ...(Object.keys(unavailable).length ? { unavailable } : {}),
          });
      }
    }
    if (list.length === 0) refused = true;
    const single = normalizeAddress(target) !== null;
    return {
      json: single ? results[0] : { selector: target, results },
      text: results
        .map((r) =>
          "value" in r
            ? `${r["address"]} ${r["path"]} = ${JSON.stringify(r["value"])}`
            : "values" in r
              ? `${r["address"]}\n${kv(Object.entries(r["values"] as object)).replace(/^/gm, "  ")}`
              : `${r["address"]}: ${JSON.stringify(r["result"])}`,
        )
        .join("\n"),
      exit: refused ? EXIT.failed : EXIT.ok,
    };
  },
};

const set: Verb = {
  name: "set",
  usage: "<doc> <address|selector> <path> <value>",
  summary:
    "set one property (value parsed through the path's schema); a selector sets every match in ONE undo step; saves in place unless -o / --no-save",
  min: 4,
  max: 4,
  options: [OUT, NO_SAVE, JSON_VALUE, LABEL, OUTPUT_FORMAT],
  reaches: ["set", "batch", "schema", "query"],
  async run({ args, session }) {
    const [doc, target, path, raw] = args.positionals as [
      string,
      string,
      string,
      string,
    ];
    const s = await session(doc);
    const list = await targets(s, target);
    if (list.length === 0)
      throw new CliError(EXIT.failed, `"${target}" matches nothing`);
    const ops: ObjectOp[] = [];
    for (const address of list) {
      const parsed = parseCliValue(
        await s.h.objects.schema(address),
        address,
        path,
        raw,
        flagBool(args, "json"),
      );
      if (!parsed.ok) throw new CliError(EXIT.failed, parsed.reason);
      ops.push({ op: "set", address, path, value: parsed.value });
    }
    const label = flagStr(args, "label");
    const result = await s.h.objects.batch(ops, label ? { label } : undefined);
    const saved = await saveIfAsked(s, args, result.applied);
    return {
      json: {
        targets: list,
        path,
        value: plain(ops[0] && (ops[0] as { value: unknown }).value),
        result: plain(result),
        saved,
      },
      text: result.applied
        ? `set ${path} on ${list.length} object(s) (${result.undoSteps} undo step)${saved ? `; saved ${(saved as { path: string }).path}` : ""}`
        : `refused: ${result.code}: ${result.reason}`,
      exit: writeExit(result),
    };
  },
};

const query: Verb = {
  name: "query",
  usage: "<doc> <selector>",
  summary:
    'list the addresses a selector matches (kind, [name=…], [label.<key>=…], "page:#1 > frame", plugin kinds)',
  min: 2,
  max: 2,
  options: [
    { name: "limit", value: "n", help: "at most n results" },
    OUTPUT_FORMAT,
  ],
  reaches: ["query"],
  async run({ args, session }) {
    const [doc, selector] = args.positionals as [string, string];
    if (!parseSelector(selector))
      throw new CliError(EXIT.usage, `"${selector}" is not a selector`);
    const s = await session(doc);
    const limit = flagStr(args, "limit");
    const addresses = await s.h.objects.query(
      selector,
      limit !== undefined ? { limit: flagNumber(args, "limit", 0) } : undefined,
    );
    return { json: { selector, addresses }, text: addresses.join("\n") };
  },
};

const schema: Verb = {
  name: "schema",
  usage: "<doc> [kind|address]",
  summary:
    "the property schema of a kind or an object; without one: every kind and typed command",
  min: 1,
  max: 2,
  options: [OUTPUT_FORMAT],
  reaches: ["schema", "kinds", "commands"],
  async run({ args, session }) {
    const [doc, what] = args.positionals as [string, string | undefined];
    const s = await session(doc);
    if (what === undefined) {
      const kinds = await s.h.objects.kinds();
      const commands = await s.h.objects.commands();
      return {
        json: { kinds, commands },
        text: [
          ...kinds.map(
            (k) =>
              `${k.kind.padEnd(28)} ${k.owner.padEnd(18)} ${k.addressForm}`,
          ),
          ...commands.map((c) => `command ${c.id} (${c.owner})`),
        ].join("\n"),
      };
    }
    const rows = await s.h.objects.schema(what);
    if (rows.length === 0)
      throw new CliError(
        EXIT.failed,
        `no kind or object "${what}" (see \`${BIN} schema <doc>\`)`,
      );
    return {
      json: { of: what, rows },
      text: rows
        .map(
          (r) =>
            `${r.path.padEnd(32)} ${describeType(r.type)}${r.access && r.access !== "readWrite" ? ` [${r.access}]` : ""}`,
        )
        .join("\n"),
    };
  },
};

const batch: Verb = {
  name: "batch",
  usage: "<doc> <ops.json>",
  summary:
    "apply a list of ObjectOps ({op:set|create|delete|invoke, …}; invoke a core.<op> command beside them) as ONE undo step, then save",
  min: 2,
  max: 2,
  options: [OUT, NO_SAVE, LABEL, OUTPUT_FORMAT],
  reaches: ["batch"],
  async run({ args, session, cwd }) {
    const [doc, opsPath] = args.positionals as [string, string];
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(resolve(cwd, opsPath), "utf8"));
    } catch (err) {
      throw new CliError(
        EXIT.usage,
        `cannot read ${opsPath}: ${(err as Error).message}`,
      );
    }
    const file = (Array.isArray(parsed) ? { ops: parsed } : parsed) as {
      ops?: unknown;
      label?: string;
    };
    if (!Array.isArray(file.ops))
      throw new CliError(
        EXIT.usage,
        `${opsPath}: expected an array of ops or { "ops": [ … ] }`,
      );
    for (const [i, op] of (file.ops as unknown[]).entries()) {
      const o = op as { op?: unknown };
      if (
        typeof o !== "object" ||
        o === null ||
        !["set", "create", "delete", "invoke"].includes(String(o.op))
      ) {
        throw new CliError(
          EXIT.usage,
          `${opsPath}: ops[${i}].op must be set | create | delete | invoke`,
        );
      }
    }
    const s = await session(doc);
    const label = flagStr(args, "label") ?? file.label;
    const result = await s.h.objects.batch(
      file.ops as ObjectOp[],
      label ? { label } : undefined,
    );
    const saved = await saveIfAsked(s, args, result.applied);
    return {
      json: {
        ops: (file.ops as unknown[]).length,
        result: plain(result),
        saved,
      },
      text: result.applied
        ? `applied ${(file.ops as unknown[]).length} op(s) in ${result.undoSteps} undo step${saved ? `; saved ${(saved as { path: string }).path}` : ""}`
        : `refused${result.index !== undefined ? ` at ops[${result.index}]` : ""}: ${result.code}: ${result.reason}`,
      exit: writeExit(result),
    };
  },
};

/** A JSON object from a file path, or inline JSON text (`{…}`). */
function readJsonObject(
  cwd: string,
  arg: string,
  what: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      arg.trimStart().startsWith("{")
        ? arg
        : readFileSync(resolve(cwd, arg), "utf8"),
    );
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `cannot read ${what} ${arg}: ${(err as Error).message}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new CliError(EXIT.usage, `${what} ${arg}: expected a JSON object`);
  return parsed as Record<string, unknown>;
}

const create: Verb = {
  name: "create",
  usage: "<doc> <kind> [props.json|{json}]",
  summary:
    "create an object of a kind (core: swatch, gradient, colorGroup, style:<family>, textVariable, layer, page, textFrame/rectangle/oval — engine protocol >= 71; or a plugin kind) with its props in ONE undo step, then save",
  min: 2,
  max: 3,
  options: [
    {
      name: "within",
      value: "address",
      help: "the container (a page for frames, e.g. page:#1)",
    },
    {
      name: "handle",
      value: "name",
      help: "the batch handle of the new object ($h:<name>)",
    },
    OUT,
    NO_SAVE,
    LABEL,
    OUTPUT_FORMAT,
  ],
  reaches: ["batch"],
  async run({ args, session, cwd }) {
    const [doc, kind, propsArg] = args.positionals as [
      string,
      string,
      string | undefined,
    ];
    const props =
      propsArg !== undefined
        ? readJsonObject(cwd, propsArg, "props")
        : undefined;
    const within = flagStr(args, "within");
    if (within !== undefined && !normalizeAddress(within))
      throw new CliError(EXIT.usage, `--within: "${within}" is not an address`);
    const handle = flagStr(args, "handle");
    const s = await session(doc);
    const op: ObjectOp = {
      op: "create",
      kind,
      ...(within ? { within } : {}),
      ...(props ? { props } : {}),
      ...(handle ? { handle } : {}),
    };
    const label = flagStr(args, "label");
    const result = await s.h.objects.batch([op], label ? { label } : undefined);
    const saved = await saveIfAsked(s, args, result.applied);
    const created = result.created ?? [];
    return {
      json: { kind, created, result: plain(result), saved },
      text: result.applied
        ? `created ${created.join(", ") || kind} (${result.undoSteps} undo step)${saved ? `; saved ${(saved as { path: string }).path}` : ""}`
        : `refused: ${result.code}: ${result.reason}`,
      exit: writeExit(result),
    };
  },
};

const del: Verb = {
  name: "delete",
  usage: "<doc> <address|selector>",
  summary:
    "delete an object (a selector deletes every match) in ONE undo step, then save",
  min: 2,
  max: 2,
  options: [OUT, NO_SAVE, LABEL, OUTPUT_FORMAT],
  reaches: ["batch", "query"],
  async run({ args, session }) {
    const [doc, target] = args.positionals as [string, string];
    const s = await session(doc);
    const list = await targets(s, target);
    if (list.length === 0)
      throw new CliError(EXIT.failed, `"${target}" matches nothing`);
    const label = flagStr(args, "label");
    const result = await s.h.objects.batch(
      list.map((address) => ({ op: "delete", address }) as ObjectOp),
      label ? { label } : undefined,
    );
    const saved = await saveIfAsked(s, args, result.applied);
    return {
      json: { targets: list, result: plain(result), saved },
      text: result.applied
        ? `deleted ${list.length} object(s) (${result.undoSteps} undo step)${saved ? `; saved ${(saved as { path: string }).path}` : ""}`
        : `refused: ${result.code}: ${result.reason}`,
      exit: writeExit(result),
    };
  },
};

const run: Verb = {
  name: "run",
  usage: "<doc> <script.js> [-- args…]",
  summary:
    "run a JS module with `paged` = host.objects + typed commands, and `paged.model` = paged's object model (global, and the default export's argument); saves when it wrote",
  min: 2,
  max: 2,
  options: [OUT, NO_SAVE, OUTPUT_FORMAT],
  reaches: [
    "query",
    "get",
    "getAll",
    "set",
    "batch",
    "schema",
    "kinds",
    "commands",
    "invoke",
    "onDidChange",
  ],
  async run({ args, session, cwd }) {
    const [doc, script] = args.positionals as [string, string];
    const file = resolve(cwd, script);
    if (!existsSync(file))
      throw new CliError(EXIT.usage, `no script ${script}`);
    const s = await session(doc);
    const o = s.h.objects;
    let writes = 0;
    const logs: string[] = [];
    const track = (r: ObjectWriteResult): ObjectWriteResult => {
      if (r.applied && r.undoSteps > 0) writes++;
      return r;
    };
    const paged = {
      query: o.query.bind(o),
      get: o.get.bind(o),
      getAll: o.getAll.bind(o),
      /** The plain value of (address, path); throws when it is not a value. */
      async value(address: string, path: string): Promise<unknown> {
        const v = await o.get(address, path);
        if (v.kind !== "value")
          throw new Error(
            `${address} ${path}: ${v.kind === "refused" ? `${v.code}: ${v.reason}` : v.kind}`,
          );
        return v.value;
      },
      set: async (
        address: string,
        path: string,
        value: unknown,
        opts?: { label?: string },
      ) => track(await o.set(address, path, value, opts)),
      batch: async (ops: readonly ObjectOp[], opts?: { label?: string }) =>
        track(await o.batch(ops, opts)),
      schema: o.schema.bind(o),
      kinds: o.kinds.bind(o),
      commands: o.commands.bind(o),
      invoke: async (command: string, cmdArgs: unknown) => {
        writes++; // a command may write; save to be safe
        return o.invoke(command, cmdArgs);
      },
      onDidChange: o.onDidChange.bind(o),
      /** paged's object model (extensions ADR 1112): the one a plug-in's
       *  `host.model` is, as the CLI's own host holds it. */
      model: s.driver.model,
      undo: () => s.driver.document.undo(),
      redo: () => s.driver.document.redo(),
      async export(format: string, out: string) {
        const done = await s.exportBytes(format);
        writeOutput(resolve(cwd, out), done.bytes);
        return { path: resolve(cwd, out), bytes: done.bytes.byteLength };
      },
      save: (out?: string) => s.save(out),
      plugins: s.plugins.map((p) => p.id),
      args: args.rest,
      log: (...parts: unknown[]) =>
        void logs.push(
          parts
            .map((p) => (typeof p === "string" ? p : JSON.stringify(plain(p))))
            .join(" "),
        ),
    };
    const g = globalThis as { paged?: unknown };
    const prev = g.paged;
    g.paged = paged;
    // A write through the model is a `paged.*` run that wrote (the
    // `scriptResult` change; the doors above count their own writes).
    const changes = s.driver.document.onDidChange((e) => {
      if (e.kind === "scriptResult") writes++;
    });
    let result: unknown;
    try {
      const mod = (await import(
        `${pathToFileURL(file).href}?run=${Date.now()}`
      )) as { default?: unknown };
      if (typeof mod.default === "function")
        result = await (mod.default as (p: typeof paged) => unknown)(paged);
    } catch (err) {
      throw new CliError(
        EXIT.failed,
        `${script}: ${err instanceof Error ? err.message : String(err)}`,
        { logs },
      );
    } finally {
      changes.dispose();
      g.paged = prev;
    }
    const saved = await saveIfAsked(
      s,
      args,
      writes > 0 || flagStr(args, "out") !== undefined,
    );
    return {
      json: { result: plain(result) ?? null, logs, writes, saved },
      text: [
        ...logs,
        ...(result !== undefined ? [JSON.stringify(plain(result))] : []),
      ].join("\n"),
    };
  },
};

const exportVerb: Verb = {
  name: "export",
  usage: "<doc>",
  summary:
    "export through core (pdf, idml, paged) or a plugin exporter (its id or extension); pdf goes through a typed exportPdf command (paged.publish) when one is installed, passing only the options given",
  min: 1,
  max: 1,
  options: [
    {
      name: "format",
      value: "pdf|idml|paged|<exporter>",
      help: "the output format (default: from -o's extension)",
    },
    { ...OUT, help: "the output file (required)" },
    {
      name: "pdf-standard",
      value: "pdf17|pdfx4|pdfx1a|pdfx3",
      help: "PDF standard (default pdf17); every PDF/X level needs a CMYK output profile: --cmyk-profile, or one the document declares",
    },
    {
      name: "pdf-flattener",
      value: "vector|raster",
      help: "how a pdfx1a or pdfx3 export flattens transparency (default: none, and a document that holds any is refused)",
    },
    {
      name: "pages",
      value: "a-b",
      help: "PDF page range (1-based, inclusive)",
    },
    {
      name: "option",
      value: "key=value",
      repeat: true,
      help: "a PDF option of the typed exporter, typed by its args; the rest take their defaults",
    },
    {
      name: "via",
      value: "command",
      help: "the typed PDF exporter command (default: media.paged.publish.exportPdf, else any *.exportPdf)",
    },
    {
      name: "core",
      help: "use core's PDF door even when a typed exporter is installed",
    },
  ],
  reaches: ["commands", "invoke"],
  async run({ args, session, cwd }) {
    const [doc] = args.positionals as [string];
    const out = flagStr(args, "out");
    if (!out) throw new CliError(EXIT.usage, "export needs -o <file>");
    const format = flagStr(args, "format") ?? out.split(".").pop()!;
    const std = flagStr(args, "pdf-standard");
    const flattener = flagStr(args, "pdf-flattener");
    const pages = flagStr(args, "pages");
    const options = flagList(args, "option");
    const s = await session(doc);
    const path = resolve(cwd, out);

    const typed =
      format.replace(/^\./, "").toLowerCase() === "pdf" &&
      !flagBool(args, "core")
        ? await pdfCommand(s, flagStr(args, "via"))
        : null;
    if (typed) {
      const given = exporterArgs(typed, {
        ...(std !== undefined ? { standard: std } : {}),
        ...(flattener !== undefined ? { flattener } : {}),
        ...(pages !== undefined ? { pages } : {}),
        options,
      });
      const { value: r, notes } = await withModuleContentDrawn(s, () =>
        typedPdf(s, typed, given),
      );
      writeOutput(path, r.bytes);
      return {
        json: {
          path,
          format: "pdf",
          via: typed.id,
          options: given,
          bytes: r.bytes.byteLength,
          ...(r.pageCount !== undefined ? { pageCount: r.pageCount } : {}),
          diagnostics: r.findings,
          ...(notes.length ? { notes } : {}),
        },
        text: [
          `wrote ${path} (pdf via ${typed.id}, ${r.bytes.byteLength} bytes)`,
          ...notes,
        ].join("\n"),
      };
    }

    if (options.length)
      throw new CliError(
        EXIT.usage,
        "--option needs a typed exporter command (install @paged-media/publish, or pass --via)",
      );
    const pdf: Record<string, unknown> = {};
    if (std) pdf["standard"] = std;
    if (flattener) pdf["flattener"] = flattener;
    if (pages) {
      const m = /^(\d+)(?:-(\d+))?$/.exec(pages);
      // Pages count from 1; the engine's `pageFrom` / `pageTo` from 0.
      const [from, to] = [Number(m?.[1]), Number(m?.[2] ?? m?.[1])];
      if (!m || from < 1 || to < from)
        throw new CliError(
          EXIT.usage,
          `--pages: "${pages}" is not a page or a range (a-b, from 1)`,
        );
      pdf["pageFrom"] = from - 1;
      pdf["pageTo"] = to - 1;
    }
    let done: Awaited<ReturnType<typeof s.exportBytes>>;
    try {
      done = await s.exportBytes(format, { pdf, via: "core" });
    } catch (err) {
      // PDF/X names an output intent; without --cmyk-profile only a profile
      // the document declares (and the engine knows) can be one.
      if (
        err instanceof CliError &&
        std?.startsWith("pdfx") &&
        !flagStr(args, "cmyk-profile") &&
        /output intent/i.test(err.message)
      )
        throw new CliError(
          err.exit,
          `${err.message} — pass --cmyk-profile <file.icc>`,
        );
      throw err;
    }
    writeOutput(path, done.bytes);
    return {
      json: {
        path,
        format: done.format,
        bytes: done.bytes.byteLength,
        diagnostics: done.diagnostics,
        ...(done.lost ? { lost: done.lost } : {}),
      },
      text: `wrote ${path} (${done.format}, ${done.bytes.byteLength} bytes)`,
    };
  },
};

const apply: Verb = {
  name: "apply",
  usage: "<doc>",
  summary:
    "apply data bindings (bindings.json) for one record of --data, then save",
  min: 1,
  max: 1,
  options: [
    ...MERGE_OPTIONS,
    {
      name: "bindings",
      value: "b.json",
      help: '{ "bindings": [ { "kind": "property", "target", "path", "expr" | "field" } | session kinds: variable, image, visibility, barcode, table, rule ] }',
    },
    {
      name: "record",
      value: "n",
      help: "the record to apply (0-based, default 0)",
    },
    OUT,
    NO_SAVE,
    OUTPUT_FORMAT,
  ],
  reaches: ["batch", "query", "schema", "invoke", "commands", "get"],
  async run({ args, session, cwd }) {
    const [doc] = args.positionals as [string];
    const data = flagStr(args, "data");
    const bindingsPath = flagStr(args, "bindings");
    if (!data || !bindingsPath)
      throw new CliError(
        EXIT.usage,
        "apply needs --data <file> and --bindings <b.json>",
      );
    const file = readBindings(resolve(cwd, bindingsPath));
    const s = await session(doc);
    await requireData(s);
    const { query: sql, total } = await loadRecords(
      s,
      resolve(cwd, data),
      flagStr(args, "query") ?? file.query,
    );
    const record = flagNumber(args, "record", file.record ?? 0);
    const report = await applyBindings(s, file, sql, record);
    const saved = await saveIfAsked(s, args, true);
    return {
      json: { records: total, ...report, saved },
      text: `applied record ${record} of ${total ?? "?"}${saved ? `; saved ${(saved as { path: string }).path}` : ""}`,
    };
  },
};

/** `data` — the document's data through the data door (`data@1`, extensions
 *  ADR 343), as any bundle reads it: the tables, a window of one, or a query
 *  (the serving bundle's guard checks it). `--data` imports a source first. */
const dataVerb: Verb = {
  name: "data",
  usage: "<doc>",
  summary:
    "the document's data through data@1: its tables, a table's records, or a query",
  min: 1,
  max: 1,
  options: [
    {
      name: "data",
      value: "x.csv",
      help: 'import a source first, as table "data" (CSV/TSV/JSON/Parquet/XLSX)',
    },
    { name: "table", value: "name", help: "the records of a table" },
    { name: "query", value: "sql", help: "the records a query gives" },
    { name: "offset", value: "n", help: "the first record (default 0)" },
    { name: "limit", value: "n", help: "at most this many records" },
    OUTPUT_FORMAT,
  ],
  reaches: ["invoke", "batch"],
  async run({ args, session, cwd }) {
    const [doc] = args.positionals as [string];
    const s = await session(doc);
    await requireData(s);
    const file = flagStr(args, "data");
    if (file) await loadRecords(s, resolve(cwd, file));
    const service = s.h.data.current()?.service;
    if (!service)
      throw new CliError(
        EXIT.failed,
        "no bundle serves the document's data (paged.data serves data@1)",
      );
    const table = flagStr(args, "table");
    const sql = flagStr(args, "query");
    try {
      if (!table && !sql) {
        const tables = await service.tables();
        return {
          json: { tables },
          text: tables
            .map(
              (t) =>
                `${t.name}\t${t.kind}\t${t.rowCount}${t.writable ? "" : "\tderived"}`,
            )
            .join("\n"),
        };
      }
      const offset = flagNumber(args, "offset", 0);
      const limit = flagStr(args, "limit")
        ? flagNumber(args, "limit", 0)
        : undefined;
      const rs = sql
        ? await service.query!(sql)
        : await service.records(table!, { offset, limit });
      const names = rs.schema.fields.map((f) => f.name);
      const rows = Array.from({ length: rs.rowCount }, (_, r) =>
        Object.fromEntries(
          names.map((n, c) => [n, rs.columns[c]?.[r] ?? null]),
        ),
      );
      const shown = sql
        ? rows.slice(offset, limit === undefined ? undefined : offset + limit)
        : rows;
      return {
        json: { fields: rs.schema.fields, records: shown },
        text: [
          names.join("\t"),
          ...shown.map((r) => names.map((n) => String(r[n] ?? "")).join("\t")),
        ].join("\n"),
      };
    } catch (err) {
      throw new CliError(
        EXIT.failed,
        `data: ${(err as Error).message ?? String(err)}`,
      );
    }
  },
};

/** Data Merge's layout options (`merge` and `generate`). */
const LAYOUT_OPTIONS: readonly OptionSpec[] = [
  {
    name: "records-per-page",
    value: "single|multiple",
    help: "Data Merge layout (default single)",
  },
  {
    name: "arrange",
    value: "rows|columns",
    help: "multiple records: fill rows or columns first (default rows)",
  },
  {
    name: "row-spacing",
    value: "pt",
    help: "multiple records: spacing between rows",
  },
  {
    name: "column-spacing",
    value: "pt",
    help: "multiple records: spacing between columns",
  },
  {
    name: "remove-blank-lines",
    help: "drop lines whose only content is an empty field",
  },
  {
    name: "image-base",
    value: "dir",
    help: "where relative image fields resolve (default: the data file's directory)",
  },
  {
    name: "image-field",
    value: "rectId=@field",
    repeat: true,
    help: "an image placeholder rectangle and its field",
  },
];

const OUT_DIR: OptionSpec = {
  name: "out",
  value: "dir",
  help: "output directory (required)",
};
const OUT_FORMAT: OptionSpec = {
  name: "format",
  value: "pdf|idml|paged",
  help: "output format (default paged); pdf through the typed exporter (paged.publish) when installed",
};

/** The flags `merge` and `generate` share, checked. */
function mergeInputs(
  verb: string,
  args: ParsedArgs,
  cwd: string,
): { dataPath: string; dir: string; format: string; flags: MergeFlags } {
  const data = flagStr(args, "data");
  const outDir = flagStr(args, "out");
  if (!data || !outDir)
    throw new CliError(
      EXIT.usage,
      `${verb} needs --data <file> and --out <dir>`,
    );
  const format = (flagStr(args, "format") ?? "paged").toLowerCase();
  if (!["pdf", "idml", "paged"].includes(format))
    throw new CliError(
      EXIT.usage,
      `--format: "${format}" is not pdf | idml | paged`,
    );
  const rpp = flagStr(args, "records-per-page") ?? "single";
  const arrange = flagStr(args, "arrange") ?? "rows";
  if (rpp !== "single" && rpp !== "multiple")
    throw new CliError(
      EXIT.usage,
      `--records-per-page: "${rpp}" is not single | multiple`,
    );
  if (arrange !== "rows" && arrange !== "columns")
    throw new CliError(
      EXIT.usage,
      `--arrange: "${arrange}" is not rows | columns`,
    );
  const imageFields: Record<string, string> = {};
  for (const f of flagList(args, "image-field")) {
    const m = /^([^=]+)=(.+)$/.exec(f);
    if (!m)
      throw new CliError(
        EXIT.usage,
        `--image-field: "${f}" is not rectId=@field`,
      );
    imageFields[m[1]!] = m[2]!;
  }
  const dataPath = resolve(cwd, data);
  return {
    dataPath,
    dir: resolve(cwd, outDir),
    format,
    flags: {
      recordsPerPage: rpp,
      arrange,
      rowSpacing: flagNumber(args, "row-spacing", 0),
      columnSpacing: flagNumber(args, "column-spacing", 0),
      removeBlankLines: flagBool(args, "remove-blank-lines"),
      imageBase: resolve(cwd, flagStr(args, "image-base") ?? dirname(dataPath)),
      ...(Object.keys(imageFields).length ? { imageFields } : {}),
    },
  };
}

/** A merge that places nothing is a failure, said as one. */
function placedNothing(total: number | null, r: MergeResult): CliError | null {
  return r.records === 0 || r.pages === 0
    ? new CliError(
        EXIT.failed,
        `merge: ${total ?? "some"} record(s) selected, but the merge placed ${r.records} on ${r.pages} page(s) — does the template's first page hold <<field>> placeholders?`,
      )
    : null;
}

/** Write the merged document; a PDF through the typed exporter. */
async function writeMerged(
  s: CliSession,
  format: string,
  path: string,
): Promise<{ bytes: number; via?: string }> {
  const done = await s.exportBytes(format);
  writeOutput(path, done.bytes);
  return {
    bytes: done.bytes.byteLength,
    ...(done.via ? { via: done.via } : {}),
  };
}

const merge: Verb = {
  name: "merge",
  usage: "<template>",
  summary:
    "Data Merge: template + records → merged document(s) in --out, as pdf | idml | paged (through paged.data's typed commands)",
  min: 1,
  max: 1,
  options: [
    ...MERGE_OPTIONS,
    OUT_DIR,
    OUT_FORMAT,
    {
      name: "per-record",
      help: "one document per record instead of one merged document",
    },
    ...LAYOUT_OPTIONS,
  ],
  reaches: ["commands", "invoke", "batch"],
  async run({ args, session, cwd }) {
    const [template] = args.positionals as [string];
    const { dataPath, dir, format, flags } = mergeInputs("merge", args, cwd);
    const data = flagStr(args, "data")!;
    const s = await session(template);
    await requireData(s);
    const { query: sql, total } = await loadRecords(
      s,
      dataPath,
      flagStr(args, "query"),
    );
    // A merge that makes nothing is a failure, said as one: never exit 0
    // with an empty --out.
    if (total === 0)
      throw new CliError(
        EXIT.failed,
        `merge: the query selects no records from ${data} (${sql})`,
      );
    if (total === null && flagBool(args, "per-record"))
      throw new CliError(
        EXIT.failed,
        `merge --per-record: the records of ${data} could not be counted (${sql})`,
      );
    const stem = baseName(template);
    const outputs: Array<Record<string, unknown>> = [];
    if (!flagBool(args, "per-record")) {
      const r = await mergeOnce(s, flags);
      const nothing = placedNothing(total, r);
      if (nothing) throw nothing;
      const path = join(dir, `${stem}-merged.${format}`);
      const wrote = await writeMerged(s, format, path);
      outputs.push({
        path,
        pages: r.pages,
        records: r.records,
        overset: r.oversetRecords,
        ...wrote,
      });
    } else {
      const n = total ?? 0;
      const width = String(Math.max(n, 1)).length;
      for (let i = 0; i < n; i++) {
        const q = await selectRecords(s, sql, [i]);
        const r = await mergeOnce(s, flags, q);
        const nothing = placedNothing(total, r);
        if (nothing) throw nothing;
        const path = join(
          dir,
          `${stem}-${String(i + 1).padStart(width, "0")}.${format}`,
        );
        const wrote = await writeMerged(s, format, path);
        outputs.push({
          path,
          record: i,
          pages: r.pages,
          overset: r.oversetRecords,
          ...wrote,
        });
        await undoMerge(s, r);
      }
    }
    return {
      json: { records: total, format, outputs },
      text: outputs
        .map((o) => `${o["path"]} (${o["pages"]} page(s))`)
        .join("\n"),
    };
  },
};

const generate: Verb = {
  name: "generate",
  usage: "<template>",
  summary:
    "a batch: one document per record or per group of records (paged.data's planBatch), each a Data Merge of the template, in --out",
  min: 1,
  max: 1,
  options: [
    ...MERGE_OPTIONS,
    OUT_DIR,
    OUT_FORMAT,
    {
      name: "per",
      value: "record|group",
      help: "one document per record, or per group of records with the same --by values (default record)",
    },
    {
      name: "by",
      value: "a,b",
      help: "--per group: the fields that make a group",
    },
    ...LAYOUT_OPTIONS,
  ],
  reaches: ["commands", "invoke", "batch"],
  async run({ args, session, cwd }) {
    const [template] = args.positionals as [string];
    const { dataPath, dir, format, flags } = mergeInputs("generate", args, cwd);
    const per = flagStr(args, "per") ?? "record";
    if (per !== "record" && per !== "group")
      throw new CliError(EXIT.usage, `--per: "${per}" is not record | group`);
    const by = (flagStr(args, "by") ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (per === "group" && by.length === 0)
      throw new CliError(EXIT.usage, "--per group needs --by <field,…>");
    if (per === "record" && by.length > 0)
      throw new CliError(EXIT.usage, "--by applies to --per group");
    const s = await session(template);
    await requireData(s);
    const { query: sql, total } = await loadRecords(
      s,
      dataPath,
      flagStr(args, "query"),
    );
    const plan = await planBatch(
      s,
      per === "group" ? "perGroup" : "perRecord",
      by,
    );
    if (plan.units.length === 0)
      throw new CliError(
        EXIT.failed,
        `generate: the query selects no records from ${flagStr(args, "data")} (${sql})`,
      );
    const stem = baseName(template);
    const width = String(plan.units.length).length;
    const outputs: Array<Record<string, unknown>> = [];
    for (const [i, unit] of plan.units.entries()) {
      const q = await selectRecords(s, sql, unit.records);
      const r = await mergeOnce(s, flags, q);
      const nothing = placedNothing(unit.records.length, r);
      if (nothing) throw nothing;
      const path = join(
        dir,
        `${stem}-${String(i + 1).padStart(width, "0")}.${format}`,
      );
      const wrote = await writeMerged(s, format, path);
      outputs.push({
        path,
        unit: unit.label,
        records: unit.records,
        pages: r.pages,
        overset: r.oversetRecords,
        ...wrote,
      });
      await undoMerge(s, r);
    }
    return {
      json: {
        records: total ?? plan.totalRecords,
        per,
        ...(by.length ? { by } : {}),
        format,
        outputs,
      },
      text: outputs
        .map(
          (o) =>
            `${o["path"]} (${o["unit"]}: ${(o["records"] as number[]).length} record(s), ${o["pages"]} page(s))`,
        )
        .join("\n"),
    };
  },
};

/** One line per argument: `name?: type`. */
function describeArgs(t: ObjectCommandInfo["args"]): string {
  if (t.kind !== "struct") return describeType(t);
  const fields = Object.entries(t.fields);
  if (fields.length === 0)
    return t.shape ? `${t.shape} (JSON, checked by core)` : "{}";
  return fields
    .map(
      ([k, f]) =>
        `${k}${f.optional || f.default !== undefined ? "?" : ""}: ${f.kind === "struct" && Object.keys(f.fields).length === 0 ? `${f.shape ?? "struct"} (JSON)` : describeType(f)}`,
    )
    .join(", ");
}

const commands: Verb = {
  name: "commands",
  usage: "[doc]",
  summary:
    "the typed commands (core content / structure ops `core.<op>` and every plugin's) with their argument schemas",
  min: 0,
  max: 1,
  options: [
    {
      name: "owner",
      value: "core|<pluginId>",
      help: "only this owner's commands",
    },
    OUTPUT_FORMAT,
  ],
  reaches: ["commands"],
  async run({ args, session }) {
    const s = await session(args.positionals[0] ?? null);
    const owner = flagStr(args, "owner");
    const list = (await s.h.objects.commands()).filter(
      (c) => owner === undefined || c.owner === owner,
    );
    return {
      json: { commands: list },
      text: list
        .map(
          (c) =>
            `${c.id.padEnd(30)} ${c.owner.padEnd(16)} ${describeArgs(c.args)}`,
        )
        .join("\n"),
    };
  },
};

/** A `bytes` argument given on the command line: `"@path"`,
 *  `{ "$file": path }` or `{ "base64": … }`, read into a Uint8Array where
 *  the command's schema says `bytes` (JSON cannot carry one). */
export function withBytes(
  type: ValueType,
  value: unknown,
  cwd: string,
): unknown {
  if (type.kind === "bytes") {
    if (typeof value === "string" && value.startsWith("@"))
      return new Uint8Array(readFileSync(resolve(cwd, value.slice(1))));
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const o = value as Record<string, unknown>;
      if (typeof o["$file"] === "string")
        return new Uint8Array(readFileSync(resolve(cwd, o["$file"])));
      if (typeof o["base64"] === "string")
        return new Uint8Array(Buffer.from(o["base64"], "base64"));
    }
    return value;
  }
  if (type.kind === "list" && Array.isArray(value))
    return value.map((v) => withBytes(type.of, v, cwd));
  if (type.kind === "map" && value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, withBytes(type.of, v, cwd)]),
    );
  if (type.kind === "struct" && value && typeof value === "object") {
    const fields = (type as { fields: Record<string, ValueType> }).fields;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        fields[k] ? withBytes(fields[k], v, cwd) : v,
      ]),
    );
  }
  return value;
}

/** The bytes a command answered: the result itself, or its one `bytes`
 *  field (`{ bytes, diagnostics }`). */
export function resultBytes(result: unknown): Uint8Array | null {
  if (result instanceof Uint8Array) return result;
  if (result && typeof result === "object") {
    const found = Object.values(result).filter(
      (v): v is Uint8Array => v instanceof Uint8Array,
    );
    if (found.length === 1) return found[0]!;
  }
  return null;
}

const RESULT_OUT: OptionSpec = {
  name: "result-out",
  value: "file",
  help: "write the bytes the command answers (an exported file) here",
};

const invoke: Verb = {
  name: "invoke",
  usage: "<doc> <commandId> [args.json|{json}]",
  summary: `run one typed command (\`${BIN} commands\` lists them; a core command is ONE undo step and answers created[]: what it made), then save`,
  min: 2,
  max: 3,
  options: [OUT, NO_SAVE, RESULT_OUT, OUTPUT_FORMAT],
  reaches: ["commands", "invoke"],
  async run({ args, session, cwd }) {
    const [doc, id, argsArg] = args.positionals as [
      string,
      string,
      string | undefined,
    ];
    const given =
      argsArg !== undefined ? readJsonObject(cwd, argsArg, "args") : {};
    const s = await session(doc);
    const known = (await s.h.objects.commands()).find((c) => c.id === id);
    if (!known)
      throw new CliError(
        EXIT.usage,
        `no typed command "${id}" (see \`${BIN} commands ${doc}\`)`,
      );
    let result: unknown;
    try {
      result = await s.h.objects.invoke(id, withBytes(known.args, given, cwd));
    } catch (err) {
      const message = (err as Error).message ?? String(err);
      return {
        json: { command: id, applied: false, error: message, saved: null },
        text: `refused: ${message}`,
        exit: EXIT.failed,
      };
    }
    const saved = await saveIfAsked(s, args, true);
    const created = (result as { created?: string[] } | null)?.created;
    const resultOut = flagStr(args, "result-out");
    let wrote: string | null = null;
    if (resultOut) {
      const bytes = resultBytes(result);
      if (!bytes)
        throw new CliError(
          EXIT.failed,
          `${id} answered no bytes to write to ${resultOut}`,
        );
      wrote = resolve(cwd, resultOut);
      writeFileSync(wrote, bytes);
    }
    return {
      json: { command: id, applied: true, result: plain(result), saved, wrote },
      text: `ran ${id}${created?.length ? `; created ${created.join(", ")}` : ""}${saved ? `; saved ${(saved as { path: string }).path}` : ""}${wrote ? `; wrote ${wrote}` : ""}`,
    };
  },
};

const plugins: Verb = {
  name: "plugins",
  usage: "[doc]",
  summary: "the loaded bundles (--plugins), their versions and object kinds",
  min: 0,
  max: 1,
  options: [OUTPUT_FORMAT],
  reaches: ["kinds"],
  async run({ args, session }) {
    const s = await session(args.positionals[0] ?? null);
    const kinds = await s.h.objects.kinds();
    const list = s.plugins.map((p) => ({
      id: p.id,
      source: p.source,
      version: p.version,
      kinds: kinds.filter((k) => k.owner === p.id).map((k) => k.kind),
    }));
    return {
      json: {
        engine: s.engineVersion,
        protocol: s.protocol,
        plugins: list,
        problems: s.pluginProblems,
      },
      text: [
        `engine ${s.engineVersion} (protocol ${s.protocol})`,
        ...list.map(
          (p) =>
            `${p.id} ${p.version ?? ""} (${p.source})${p.kinds.length ? ` kinds: ${p.kinds.join(", ")}` : ""}`,
        ),
        ...s.pluginProblems.map((p) => `! ${p.source}: ${p.error}`),
      ].join("\n"),
    };
  },
};

const ai: Verb = {
  name: "ai",
  usage: "<doc> <brief> | --new <size> <brief>",
  summary:
    "Claude (claude-haiku-5-5) writes and runs paged.* scripts until the brief is done; saves when it wrote. Needs ANTHROPIC_API_KEY or `ant auth login`",
  min: 1,
  max: 2,
  options: [OUT, NO_SAVE, OUTPUT_FORMAT, ...AI_OPTIONS],
  reaches: [],
  async run({ args, session }) {
    const size = flagStr(args, "new");
    const [doc, brief] =
      size !== undefined
        ? [null, args.positionals[0]]
        : (args.positionals as [string, string | undefined]);
    if (size !== undefined && args.positionals.length !== 1)
      throw new CliError(EXIT.usage, "with --new, pass only the brief");
    if (!brief?.trim()) throw new CliError(EXIT.usage, "the brief is empty");
    if (
      size !== undefined &&
      !flagBool(args, "no-save") &&
      flagStr(args, "out") === undefined
    )
      throw new CliError(EXIT.usage, "with --new, say where to save with -o");
    const pageSize = size !== undefined ? parsePageSize(size) : null;
    const s = await session(doc);
    if (pageSize) await s.h.newBlank(pageSize[0], pageSize[1]);
    const done = await runAiVerb(s, brief, args);
    const saved = await saveIfAsked(
      s,
      args,
      done.scripts > 0 || flagStr(args, "out") !== undefined,
    );
    return { json: { ...(done.json as object), saved }, text: done.text };
  },
};

const ML_OPTIONS: readonly OptionSpec[] = [
  {
    name: "out",
    short: "o",
    value: "file.png",
    help: "write the image here (generate, edit)",
  },
  {
    name: "width",
    value: "px",
    help: "image width, a multiple of 8 (generate; default 1024)",
  },
  {
    name: "height",
    value: "px",
    help: "image height, a multiple of 8 (generate; default 1024)",
  },
  { name: "seed", value: "n", help: "the seed (-1: random)" },
  { name: "steps", value: "n", help: "denoising steps" },
  {
    name: "negative",
    value: "text",
    help: "what to keep out of the image (generate)",
  },
  { name: "image", value: "in.png", help: "the image to edit (edit)" },
  {
    name: "mask",
    value: "mask.png",
    help: "white where the edit may change the image (edit)",
  },
  {
    name: "ref",
    value: "ref.png",
    repeat: true,
    help: "a reference image, up to 10 (edit)",
  },
  {
    name: "strength",
    value: "0..1",
    help: "how far the masked region may move (edit)",
  },
  OUTPUT_FORMAT,
];

const ml: Verb = {
  name: "ml",
  usage: "<health|generate|edit> [prompt]",
  summary:
    "the local image model (paged-ml-host on this machine, extensions ADR 1100): its health, text to image, and an image edited by a prompt (mask, references); nothing leaves the machine",
  min: 1,
  max: 2,
  options: ML_OPTIONS,
  reaches: [],
  async run({ args, cwd }) {
    const [sub, prompt] = args.positionals as [string, string | undefined];
    const { backend, client } = cliMlBackend(
      mlHostUrl(flagStr(args, "ml-host")),
    );
    if (sub === "health") {
      try {
        const health = await client.health();
        return {
          json: { host: client.baseUrl, ...health },
          text: health.ready
            ? `paged-ml-host ${health.version} at ${client.baseUrl}: ready (${health.model.id})`
            : `paged-ml-host ${health.version} at ${client.baseUrl}: not ready (runtime ${health.runtime.found ? "found" : "missing"}, model ${health.model.configured ? "configured" : "not configured"})`,
          exit: health.ready ? 0 : EXIT.failed,
        };
      } catch (err) {
        return {
          json: {
            host: client.baseUrl,
            ok: false,
            error: (err as Error).message,
          },
          text: (err as Error).message,
          exit: EXIT.failed,
        };
      }
    }
    if (sub !== "generate" && sub !== "edit")
      throw new CliError(
        EXIT.usage,
        `ml: "${sub}" is not health, generate or edit`,
      );
    if (!prompt)
      throw new CliError(EXIT.usage, `ml ${sub}: the prompt is missing`);
    const out = flagStr(args, "out");
    if (!out)
      throw new CliError(EXIT.usage, `ml ${sub}: --out <file.png> is missing`);
    const num = (name: string): number | undefined => {
      const v = flagStr(args, name);
      if (v === undefined) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n))
        throw new CliError(EXIT.usage, `--${name} ${v} is not a number`);
      return n;
    };
    const seed = num("seed");
    const steps = num("steps");
    const common = {
      ...(seed !== undefined ? { seed } : {}),
      ...(steps !== undefined ? { steps } : {}),
    };
    const readPng = async (flag: string, path: string) => {
      const full = resolve(cwd, path);
      if (!existsSync(full))
        throw new CliError(EXIT.usage, `--${flag} ${path}: no such file`);
      return decodePng(new Uint8Array(readFileSync(full)));
    };
    let result;
    try {
      if (sub === "generate") {
        const negative = flagStr(args, "negative");
        const request = {
          prompt,
          width: num("width") ?? 1024,
          height: num("height") ?? 1024,
          ...(negative ? { negativePrompt: negative } : {}),
          ...common,
        };
        checkMlRequest("generate", request);
        result = await backend.run("generate", request);
      } else {
        const image = flagStr(args, "image");
        if (!image)
          throw new CliError(
            EXIT.usage,
            "ml edit: --image <in.png> is missing",
          );
        const mask = flagStr(args, "mask");
        const refs = flagList(args, "ref");
        const strength = num("strength");
        const maskImage = mask ? await readPng("mask", mask) : null;
        const request = {
          prompt,
          image: await readPng("image", image),
          ...(maskImage
            ? {
                mask: {
                  width: maskImage.width,
                  height: maskImage.height,
                  data: Uint8Array.from(
                    { length: maskImage.width * maskImage.height },
                    (_, i) => maskImage.data[i * 4]!,
                  ),
                },
              }
            : {}),
          ...(refs.length
            ? {
                references: await Promise.all(
                  refs.map((r) => readPng("ref", r)),
                ),
              }
            : {}),
          ...(strength !== undefined ? { strength } : {}),
          ...common,
        };
        checkMlRequest("edit", request);
        result = await backend.run("edit", request);
      }
    } catch (err) {
      if (err instanceof CliError) throw err;
      const message = (err as Error).message;
      return {
        json: { ok: false, error: message, wrote: null },
        text: message,
        exit: err instanceof TypeError ? EXIT.usage : EXIT.failed,
      };
    }
    const wrote = resolve(cwd, out);
    writeFileSync(wrote, await encodePng(result.image));
    return {
      json: {
        ok: true,
        provider: result.provider,
        tier: result.tier,
        model: result.model ?? null,
        width: result.image.width,
        height: result.image.height,
        wrote,
      },
      text: `wrote ${wrote} (${result.image.width}×${result.image.height}, ${result.provider}${result.model ? ` ${result.model}` : ""})`,
    };
  },
};

const describe: Verb = {
  name: "describe",
  usage: "[doc]",
  summary:
    "kinds × schemas × typed commands × verbs, as one JSON document (for agents and the docs)",
  min: 0,
  max: 1,
  options: [],
  reaches: ["kinds", "schema", "commands"],
  async run({ args, session }) {
    const s = await session(args.positionals[0] ?? null);
    const kinds = await s.h.objects.kinds();
    const out = [];
    for (const k of kinds)
      out.push({ ...k, schema: await s.h.objects.schema(k.kind) });
    return {
      json: {
        engine: s.engineVersion,
        protocol: s.protocol,
        plugins: s.plugins.map((p) => ({ id: p.id, version: p.version })),
        kinds: out,
        commands: await s.h.objects.commands(),
        verbs: VERBS.map((v) => ({
          name: v.name,
          usage: v.usage,
          summary: v.summary,
          reaches: v.reaches,
        })),
      },
    };
  },
};

const mcp: Verb = {
  name: "mcp",
  usage: "",
  summary:
    "serve the paged MCP tools over stdio, as the engine's Rust `paged mcp` does: a library's documents (store tools), and the engine run here (open_document, run_script, render_page, save_document, create_document, export_document)",
  min: 0,
  max: 0,
  options: [
    {
      name: "library",
      value: "dir",
      help: "the library directory (default: $PAGED_LIBRARY, else ~/.paged/library)",
    },
  ],
  reaches: [],
  async run({ args, cwd }) {
    const library = resolve(cwd, flagStr(args, "library") ?? defaultLibrary());
    if (existsSync(library) && !statSync(library).isDirectory())
      throw new CliError(
        EXIT.usage,
        `--library: ${library} is not a directory`,
      );
    let host: LocalHost;
    try {
      host = await LocalHost.create({
        library,
        session: sessionOptions(args, cwd),
      });
    } catch (err) {
      throw new CliError(
        EXIT.usage,
        `cannot boot the engine: ${(err as Error).message}`,
      );
    }
    try {
      await serveStdio(host);
    } finally {
      host.dispose();
    }
    return { json: null, silent: true };
  },
};

export const VERBS: readonly Verb[] = [
  get,
  set,
  create,
  del,
  query,
  schema,
  batch,
  commands,
  invoke,
  run,
  ai,
  exportVerb,
  dataVerb,
  apply,
  merge,
  generate,
  preflight,
  packageVerb,
  plugins,
  describe,
  template,
  ml,
  mcp,
];

export function sessionOptions(
  args: ParsedArgs,
  cwd: string,
  env: Record<string, string | undefined> = process.env,
): SessionOptions {
  // Bundles load on request only: `--no-plugins`, then `--plugins`, then
  // PAGED_PLUGINS; with none of them, nothing loads.
  const requested = flagBool(args, "no-plugins")
    ? ""
    : (flagStr(args, "plugins") ?? env["PAGED_PLUGINS"] ?? "");
  const plugins = parsePluginSelection(requested);
  const font = flagStr(args, "font");
  const noDefaultFont = flagBool(args, "no-default-font");
  if (font && noDefaultFont)
    throw new CliError(
      EXIT.usage,
      "--font and --no-default-font contradict each other",
    );
  const cmykProfile = flagStr(args, "cmyk-profile");
  const engineFrom = flagStr(args, "engine-from");
  const mlHost = flagStr(args, "ml-host");
  return {
    ...(mlHost ? { mlHost } : {}),
    cwd,
    plugins,
    ...(font ? { font } : {}),
    ...(noDefaultFont ? { noDefaultFont } : {}),
    ...(cmykProfile ? { cmykProfile } : {}),
    ...(engineFrom ? { engineFrom } : {}),
  };
}

export { openSession, basename };
