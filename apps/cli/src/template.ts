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

// `template` with plug-ins (editor plan F6, G2). The native `paged template`
// lists, fills and checks a template's fields, those of the built-in modules
// included (engine ADR 1548). What is here is the part only a plug-in can do:
// a field of a kind the native program does not have is read and written by
// the plug-in that owns it, through `host.objects`.
//
//   fields <doc>                       the native program's list, such a field with its value
//   kinds                              the native program's kinds and the plug-ins'
//   fill <template> --values … -o …    the native program fills its fields, then the plug-ins
//                                      theirs, in a filler session, so the engine checks
//                                      their writes as it checks its own
//   check <template> <filled>          the template with the submission's plug-in fields, which
//                                      the native program fills and compares, and the
//                                      plug-ins' objects compared here
//
// A plug-in's value is plain JSON; a picture is `{ "$file": "<path>" }`.

import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import { flagStr, type OptionSpec } from "./args";
import { CliError, EXIT } from "./errors";
import { pendingContent, pendingLine } from "./module-content";
import {
  captureNative,
  must,
  nativeOnly,
  standIn,
  WRITE_OPTIONS,
  withTempFolder,
} from "./native";
import { baseName, type CliSession } from "./session";
import type { Verb, VerbContext } from "./verbs";

interface FieldRow {
  field: {
    name: string;
    kind: string;
    module?: { kind: string; def?: unknown } | null;
  };
  targetId: string;
  value?: unknown;
}

interface FieldValue {
  name: string;
  value: unknown;
}

const moduleRef = (r: FieldRow) =>
  r.field.module
    ? {
        name: r.field.name,
        targetId: r.targetId,
        kind: r.field.module.kind,
        def: r.field.module.def ?? null,
      }
    : null;

/** What the native program answers to `paged template …` as JSON. */
async function native<T>(ctx: VerbContext, ...args: string[]): Promise<T> {
  const said = await captureNative(["template", ...args, "--json"], ctx.cwd);
  return JSON.parse(must(said, `template ${args[0]}`, () => {})) as T;
}

interface FieldKind {
  kind: string;
  title: string;
  control: { kind: string };
}

/** The kinds of field the native program has. */
const nativeKinds = async (ctx: VerbContext): Promise<FieldKind[]> =>
  (await native<{ kinds: FieldKind[] }>(ctx, "kinds")).kinds;

/** Whether a field is a plug-in's, which the native program does not read. */
async function ofPlugin(ctx: VerbContext): Promise<(r: FieldRow) => boolean> {
  const own = new Set((await nativeKinds(ctx)).map((k) => k.kind));
  return (r) => Boolean(r.field.module && !own.has(r.field.module.kind));
}

/** The fields of the document at `path`; a plug-in's with the value it reads
 *  in the session `s` of that document, or null when it is not loaded. */
async function fields(
  ctx: VerbContext,
  s: CliSession,
  path: string,
): Promise<FieldRow[]> {
  const { fields } = await native<{ fields: FieldRow[] }>(ctx, "fields", path);
  const theirs = await ofPlugin(ctx);
  for (const row of fields.filter(theirs)) {
    const read = s.h.objects.readTemplateField(moduleRef(row)!);
    const value = await read.then(
      (r) => r.value,
      () => null,
    );
    row.value = value === null ? null : { kind: "module", value };
  }
  return fields;
}

/** A value as the plug-in takes it: the wire's wrapped text or
 *  visibility unwrapped, a `{ "$file" }` picture read from disk. */
function moduleValue(cwd: string, v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if (o["kind"] === "module") return o["value"];
    if (o["kind"] === "text" && typeof o["text"] === "string") return o["text"];
    if (o["kind"] === "visible" && typeof o["visible"] === "boolean")
      return o["visible"];
    if (typeof o["$file"] === "string") {
      const path = resolve(cwd, o["$file"]);
      return {
        name: basename(path),
        bytes: new Uint8Array(readFileSync(path)),
      };
    }
  }
  return v;
}

/** Write the plug-ins' fields in a filler session; throws what a plug-in, or
 *  the engine for it, refused. */
async function fillPlugins(
  ctx: VerbContext,
  s: CliSession,
  rows: readonly FieldRow[],
  values: readonly FieldValue[],
): Promise<void> {
  if (values.length === 0) return;
  const role = {
    kind: "setSessionPolicy",
    payload: { policy: { role: "filler" } },
  };
  const reply = await s.driver.editor.client.send(role as never);
  if (reply.kind !== "sessionPolicyApplied")
    throw new CliError(
      EXIT.failed,
      `the engine did not take the filler role (${reply.kind})`,
    );
  // In the template's field order, whatever order the values came in: what
  // one write leaves may be what the next reads.
  const given = new Map(values.map((v) => [v.name, v.value]));
  const problems: { name: string; problem: string }[] = [];
  for (const row of rows.filter((r) => given.has(r.field.name))) {
    const ref = moduleRef(row)!;
    try {
      const r = await s.h.objects.writeTemplateField(
        ref,
        moduleValue(ctx.cwd, given.get(ref.name)),
      );
      if (!r.ok) problems.push({ name: ref.name, problem: r.problem });
    } catch (err) {
      problems.push({
        name: ref.name,
        problem: /unknownFieldKind/.test(String(err))
          ? `the module of ${ref.kind} is not loaded`
          : (err as Error).message,
      });
    }
  }
  if (problems.length > 0)
    throw new CliError(EXIT.failed, "values do not fit their fields", {
      problems,
    });
}

/** `template` with `values`, open in a session: the native program's fields
 *  by it, then the plug-ins' by them. */
async function filled(
  ctx: VerbContext,
  template: string,
  values: unknown,
  temp: string,
): Promise<CliSession> {
  const { fields } = await native<{ fields: FieldRow[] }>(
    ctx,
    "fields",
    template,
  );
  const theirs = fields.filter(await ofPlugin(ctx));
  const { own, plugins } = splitValues(values, (name) =>
    theirs.some((r) => r.field.name === name),
  );
  const json = join(temp, "values.json");
  const from = join(temp, `${baseName(template)}.paged`);
  writeFileSync(json, JSON.stringify(own));
  must(
    await captureNative(
      ["template", "fill", template, `--values=${json}`, "-o", from],
      ctx.cwd,
    ),
    "template fill",
    () => {},
  );
  const s = await ctx.session(template, from);
  await fillPlugins(ctx, s, theirs, plugins);
  return s;
}

/** `--values`: JSON, or a file that holds it. */
function readValues(cwd: string, arg: string): unknown {
  const text = /^\s*[[{]/.test(arg)
    ? arg
    : readFileSync(resolve(cwd, arg), "utf8");
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `--values is not JSON: ${(err as Error).message}`,
    );
  }
}

/** Values, a list of {name, value} or an object of name → value: the
 *  plug-ins' apart, the rest as it was given. */
function splitValues(
  values: unknown,
  isPlugins: (name: string) => boolean,
): { own: unknown; plugins: FieldValue[] } {
  if (Array.isArray(values)) {
    const list = values as FieldValue[];
    return {
      own: list.filter((v) => !isPlugins(v?.name)),
      plugins: list.filter((v) => isPlugins(v?.name)),
    };
  }
  const entries = Object.entries((values ?? {}) as Record<string, unknown>);
  return {
    own: Object.fromEntries(entries.filter(([name]) => !isPlugins(name))),
    plugins: entries
      .filter(([name]) => isPlugins(name))
      .map(([name, value]) => ({ name, value })),
  };
}

/** The readable properties of every object of a plug-in, content included,
 *  keyed by address: what two documents' plug-in content is compared by. The
 *  native program compares the built-in modules' own. */
async function pluginObjects(s: CliSession): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const k of await s.h.objects.kinds()) {
    if (k.owner === "core") continue;
    let addresses: readonly string[] = [];
    try {
      addresses = await s.h.objects.query(k.kind);
    } catch {
      continue;
    }
    for (const address of addresses) {
      const all = await s.h.objects.getAll(address, { content: true });
      // A derived row is computed from the session (a query's record count
      // once its source loaded), not stored in the document: two documents
      // are compared by what they hold.
      const derived = new Set(
        (await s.h.objects.schema(address))
          .filter((r) => r.access === "derived")
          .map((r) => r.path),
      );
      const values: Record<string, unknown> = {};
      for (const [path, v] of Object.entries(all))
        if (v.kind === "value" && !derived.has(path)) values[path] = v.value;
      out.set(address, JSON.stringify(values));
    }
  }
  return out;
}

interface NativeCheck {
  ok: boolean;
  values: FieldValue[];
  pagesThatDiffer: string[];
  documentDiffers: boolean;
  differences: string[];
}

/** Is `submission` the template with only its fields changed? */
async function check(ctx: VerbContext, template: string, submission: string) {
  const { cwd } = ctx;
  const submitted = await ctx.session(submission);
  const theirs = (await fields(ctx, submitted, submission))
    .filter(await ofPlugin(ctx))
    .flatMap((r) => (r.value ? [{ name: r.field.name, value: r.value }] : []));
  return withTempFolder(async (temp) => {
    // The plug-ins' fields as submitted; the native program fills its own.
    const expected = await filled(ctx, template, theirs, temp);
    const refilled = join(temp, "refilled.paged");
    writeFileSync(refilled, await expected.paged());
    const said = await captureNative(
      [
        "template",
        "check",
        ...standIn(refilled, resolve(cwd, template)),
        submission,
        ...ctx.args.native,
        "--json",
      ],
      cwd,
    );
    if (said.code !== 0 && said.stdout.trim() === "")
      throw new CliError(
        EXIT.failed,
        `paged template check: ${said.stderr.trim()}`,
      );
    const found = JSON.parse(said.stdout) as NativeCheck;
    // Both as they are when just opened: a session also knows what was read
    // from its sources since.
    const [wanted, actual] = [
      await pluginObjects(await ctx.session(refilled)),
      await pluginObjects(await ctx.session(submission)),
    ];
    const differences = [
      ...new Set([...wanted.keys(), ...actual.keys()]),
    ].filter((address) => wanted.get(address) !== actual.get(address));
    return {
      ...found,
      ok: found.ok && differences.length === 0,
      values: [...found.values, ...theirs],
      differences: [...new Set([...found.differences, ...differences])],
      // Content a headless session draws as an older picture: not a change
      // outside the fields, but what a PDF written here would get wrong.
      pending: await pendingContent(submitted),
    };
  });
}

const VALUES: OptionSpec = {
  name: "values",
  value: "json|file",
  help: "the field values, as `paged template fill` takes them; a plug-in's field takes the plug-in's value (a picture: {\"$file\": path})",
};

export const template: Verb = {
  name: "template",
  native: ["template"],
  alwaysNative: ["ingest"],
  usage: "fields <doc> | kinds | fill <template> | check <template> <filled>",
  summary:
    "template fields: list them, fill them as a filler, check that a filled document changed only its fields, a loaded plug-in's fields included",
  min: 1,
  max: 3,
  options: [
    VALUES,
    {
      name: "out",
      short: "o",
      value: "file",
      help: "fill: write the result here (.paged, .idml or .pdf, with the options of `paged export`)",
    },
    ...WRITE_OPTIONS,
  ],
  reaches: ["templateFieldKinds", "readTemplateField", "writeTemplateField"],
  async run(ctx) {
    const { args, session, cwd } = ctx;
    const [sub, doc, other] = args.positionals as [
      string,
      string | undefined,
      string | undefined,
    ];
    if (sub === "kinds") {
      const own = await nativeKinds(ctx);
      const known = new Set(own.map((k) => k.kind));
      const loaded = await (await session(null)).h.objects.templateFieldKinds();
      const kinds = [...own, ...loaded.filter((k) => !known.has(k.kind))];
      return {
        json: { kinds },
        text: kinds
          .map((k) => `${k.kind}\t${k.control.kind}\t${k.title}`)
          .join("\n"),
      };
    }
    if (!["fields", "fill", "check"].includes(sub))
      throw new CliError(
        EXIT.usage,
        `template: unknown subcommand "${sub}" (fields, kinds, fill, check, ingest)`,
      );
    if (!doc)
      throw new CliError(EXIT.usage, `template ${sub} needs a document`);
    if (sub === "fields") {
      const unread = nativeOnly(args);
      if (unread)
        throw new CliError(
          EXIT.usage,
          `template fields does not take ${unread}`,
        );
    }
    if (sub === "fields") {
      const rows = await fields(ctx, await session(doc), doc);
      return {
        json: { fields: rows },
        text: rows.length
          ? rows
              .map(
                (r) =>
                  `${r.field.name}\t${r.field.kind}\t${JSON.stringify(r.value ?? null)}`,
              )
              .join("\n")
          : "no fields",
      };
    }
    if (sub === "check") {
      if (!other)
        throw new CliError(
          EXIT.usage,
          "template check needs <template> <filled>",
        );
      const { pending, ...found } = await check(ctx, doc, other);
      return {
        json: { ...found, pending },
        text: [
          found.ok
            ? "ok: only the template's fields differ"
            : [
                "changed outside the template's fields:",
                ...found.pagesThatDiffer.map((p) => `page ${p}`),
                ...(found.documentDiffers ? ["the document"] : []),
                ...found.differences,
              ].join("\n"),
          ...pending.map(pendingLine),
        ].join("\n"),
        exit: found.ok ? EXIT.ok : EXIT.failed,
      };
    }

    const out = flagStr(args, "out");
    if (!out) throw new CliError(EXIT.usage, `template ${sub} needs -o <file>`);
    const given = flagStr(args, "values");
    if (!given) throw new CliError(EXIT.usage, "template fill needs --values");
    return withTempFolder(async (temp) => {
      const s = await filled(ctx, doc, readValues(cwd, given), temp);
      // A PDF of content this session cannot draw (an edited picture whose
      // composite needs a GPU) would show the old picture: refused, loudly.
      if (extname(out).toLowerCase() === ".pdf") {
        const pending = await pendingContent(s);
        if (pending.length > 0)
          throw new CliError(
            EXIT.failed,
            `template fill: ${pending.length} object(s) cannot be drawn here; write .paged and export it where they render`,
            { pending: pending.map(pendingLine) },
          );
      }
      const saved = await s.write(out);
      const kept = join(temp, "filled.paged");
      writeFileSync(kept, await s.paged());
      return {
        json: { ...saved, fields: await fields(ctx, s, kept) },
        text: `wrote ${saved.path}`,
      };
    });
  },
};
