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

// `template` with plug-ins (editor plan F6, G2). A template's own fields are
// the native `paged template`'s: it lists, fills and checks them, with the
// messages the browser's template form sends (engine ADR 1001). What is here is
// the part only a module can do: a module field (a sheet's cell, a doc's block)
// is read and written by the module that owns its kind, through `host.objects`.
//
//   fields <doc>                       the fields, a module field with its module's value
//   kinds                              the module field kinds the loaded modules offer
//   fill <template> --values … -o …    the native program fills the engine's fields, then the
//                                      modules theirs, in a filler session, so the engine
//                                      checks their writes as it checks its own
//   check <template> <filled>          both again: the template refilled with the submission's
//                                      values, the document compared by the native program and
//                                      the modules' objects here
//   ingest <doc> -o …                  a document tagged for XML opened as a template
//                                      (engine ADR 1002); the native program has no such command
//
// A module value is plain JSON; a picture is `{ "$file": "<path>" }`.

import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import { flagBool, flagStr, type OptionSpec } from "./args";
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

interface Reply {
  kind: string;
  payload: Record<string, unknown> & {
    problems?: { name: string; problem: string }[];
  };
}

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

const send = (s: CliSession, kind: string, payload?: unknown): Promise<Reply> =>
  s.driver.editor.client.send(
    (payload === undefined ? { kind } : { kind, payload }) as never,
  ) as unknown as Promise<Reply>;

async function takeRole(s: CliSession, role: "filler" | "author") {
  const reply = await send(s, "setSessionPolicy", { policy: { role } });
  if (reply.kind !== "sessionPolicyApplied")
    throw new CliError(
      EXIT.failed,
      `the engine did not take the session role (${reply.kind})`,
    );
}

/** The template's fields; a module field's value comes from its module
 *  (`{ kind: "module", value }`), or is null when the module is not
 *  loaded. */
async function fields(s: CliSession): Promise<FieldRow[]> {
  const rows = (await s.driver.editor.client.collection(
    "templateFields" as never,
  )) as FieldRow[];
  for (const row of rows) {
    const ref = moduleRef(row);
    if (!ref) continue;
    try {
      const { value } = await s.h.objects.readTemplateField(ref);
      row.value = value === null ? null : { kind: "module", value };
    } catch {
      row.value = null;
    }
  }
  return rows;
}

/** A module value as its module takes it: the wire's wrapped text or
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

/** Write the modules' fields in a filler session; throws what a module, or
 *  the engine for it, refused. */
async function fillModules(
  s: CliSession,
  values: readonly FieldValue[],
  cwd: string,
): Promise<void> {
  if (values.length === 0) return;
  await takeRole(s, "filler");
  // In the template's field order, whatever order the values came in: a
  // module's writes may depend on the order (a sheet counts its writes), and
  // `check` refills in this order too.
  const given = new Map(values.map((v) => [v.name, v.value]));
  const problems: { name: string; problem: string }[] = [];
  for (const row of await fields(s)) {
    const ref = moduleRef(row);
    if (!ref || !given.has(ref.name)) continue;
    try {
      const r = await s.h.objects.writeTemplateField(
        ref,
        moduleValue(cwd, given.get(ref.name)),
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

/** The template filled, open in a session: the engine's fields by the native
 *  program, then the modules' by their modules. */
async function filled(
  ctx: VerbContext,
  template: string,
  values: { engine: unknown; modules: readonly FieldValue[] },
  temp: string,
): Promise<CliSession> {
  const json = join(temp, "values.json");
  const from = join(temp, `${baseName(template)}.paged`);
  writeFileSync(json, JSON.stringify(values.engine));
  must(
    await captureNative(
      ["template", "fill", template, `--values=${json}`, "-o", from],
      ctx.cwd,
    ),
    "template fill",
    () => {},
  );
  const s = await ctx.session(template, from);
  await fillModules(s, values.modules, ctx.cwd);
  return s;
}

/** `--values`, a list of {name, value} or an object of name → value: the
 *  modules' apart, the rest as it was given. */
function splitValues(
  cwd: string,
  arg: string,
  isModule: (name: string) => boolean,
): { engine: unknown; modules: FieldValue[] } {
  const text = /^\s*[[{]/.test(arg)
    ? arg
    : readFileSync(resolve(cwd, arg), "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `--values is not JSON: ${(err as Error).message}`,
    );
  }
  if (Array.isArray(parsed)) {
    const list = parsed as FieldValue[];
    return {
      engine: list.filter((v) => !isModule(v?.name)),
      modules: list.filter((v) => isModule(v?.name)),
    };
  }
  const entries = Object.entries((parsed ?? {}) as Record<string, unknown>);
  return {
    engine: Object.fromEntries(entries.filter(([name]) => !isModule(name))),
    modules: entries
      .filter(([name]) => isModule(name))
      .map(([name, value]) => ({ name, value })),
  };
}

/** The names of the module fields of `doc`, as the native program lists
 *  them. */
async function moduleFields(cwd: string, doc: string): Promise<Set<string>> {
  const listed = JSON.parse(
    must(
      await captureNative(["template", "fields", doc, "--json"], cwd),
      "template fields",
      () => {},
    ),
  ) as { fields: FieldRow[] };
  return new Set(
    listed.fields.filter((r) => r.field.module).map((r) => r.field.name),
  );
}

/** Every module object's readable properties, content included, keyed by
 *  address: what two documents' module content is compared by. */
async function moduleObjects(s: CliSession): Promise<Map<string, string>> {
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
  pagesThatDiffer: string[];
  documentDiffers: boolean;
}

/** Is `submission` the template with only its fields changed? */
async function check(ctx: VerbContext, template: string, submission: string) {
  const { cwd } = ctx;
  const submitted = await ctx.session(submission);
  const values = (await fields(submitted)).flatMap((r) =>
    r.value ? [{ name: r.field.name, value: r.value, of: r.field.module }] : [],
  );
  const plain = ({ name, value }: FieldValue): FieldValue => ({ name, value });
  return withTempFolder(async (temp) => {
    const expected = await filled(
      ctx,
      template,
      {
        engine: values.filter((v) => !v.of).map(plain),
        modules: values.filter((v) => v.of).map(plain),
      },
      temp,
    );
    // Both as they are when just opened: a session also knows what was read
    // from its sources since.
    const refilled = join(temp, "refilled.paged");
    writeFileSync(refilled, await expected.paged());
    const [wanted, actual] = [
      await moduleObjects(await ctx.session(refilled)),
      await moduleObjects(await ctx.session(submission)),
    ];
    const differences = [
      ...new Set([...wanted.keys(), ...actual.keys()]),
    ].filter((address) => wanted.get(address) !== actual.get(address));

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
    const document = JSON.parse(said.stdout) as NativeCheck;
    return {
      ok: document.ok && differences.length === 0,
      values: values.map(plain),
      pagesThatDiffer: document.pagesThatDiffer,
      documentDiffers: document.documentDiffers,
      // The modules' objects that differ outside their fields.
      differences,
      // Content a headless session draws as an older picture: not a change
      // outside the fields, but what a PDF written here would get wrong.
      pending: await pendingContent(submitted),
    };
  });
}

interface Derivation {
  skipped: { elementId: string; tag: string; reason: string }[];
}

/** `ingest`: the fields the document's XML tags describe, written as the
 *  template's policy in an author's session, tagged ranges made placeholder
 *  runs (engine ADR 1002), the same message the editor's File ▸ Open as
 *  template sends. */
async function ingest(
  s: CliSession,
  options: { includeNames: boolean; includePlaceholders: boolean },
): Promise<Derivation> {
  await takeRole(s, "author");
  const derived = await send(s, "requestDerivedTemplateFields", { options });
  if (derived.kind !== "derivedTemplateFields")
    throw new CliError(EXIT.failed, `the engine answered ${derived.kind}`);
  const derivation = derived.payload["derivation"] as Derivation;
  const reply = await send(s, "openAsTemplate", { options, only: null });
  if (reply.kind === "templateFieldsRefused")
    throw new CliError(EXIT.failed, "nothing in the document is a field", {
      problems: reply.payload.problems ?? [],
      skipped: derivation.skipped,
    });
  if (reply.kind !== "mutationApplied")
    throw new CliError(
      EXIT.failed,
      `ingest refused: ${JSON.stringify(reply.payload)}`,
    );
  return derivation;
}

const VALUES: OptionSpec = {
  name: "values",
  value: "json|file",
  help: "the field values, as `paged template fill` takes them; a module field's value is its module's (a picture: {\"$file\": path})",
};

export const template: Verb = {
  name: "template",
  native: ["template"],
  nodeOnly: ["kinds", "ingest"],
  usage:
    "fields <doc> | kinds | fill <template> | check <template> <filled> | ingest <doc>",
  summary:
    "template fields: list them, fill them as a filler, check that a filled document changed only its fields, a loaded module's fields included; ingest a document tagged for XML as a template",
  min: 1,
  max: 3,
  options: [
    VALUES,
    {
      name: "out",
      short: "o",
      value: "file",
      help: "fill, ingest: write the result here (.paged, .idml or .pdf, with the options of `paged export`)",
    },
    ...WRITE_OPTIONS,
    {
      name: "names",
      help: "ingest: untagged items with a name become fields too",
    },
    {
      name: "placeholders",
      help: "ingest: plugin placeholders become fields too",
    },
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
      const s = await session(null);
      const kinds = await s.h.objects.templateFieldKinds();
      return {
        json: { kinds },
        text: kinds.length
          ? kinds
              .map((k) => `${k.kind}\t${k.control.kind}\t${k.title}`)
              .join("\n")
          : "no module field kinds",
      };
    }
    if (!["fields", "fill", "check", "ingest"].includes(sub))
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
      const rows = await fields(await session(doc));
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
    if (sub === "ingest") {
      const s = await session(doc);
      const { skipped } = await ingest(s, {
        includeNames: flagBool(args, "names"),
        includePlaceholders: flagBool(args, "placeholders"),
      });
      const saved = await s.write(out);
      const rows = await fields(s);
      return {
        json: { ...saved, fields: rows, skipped },
        text: [
          `wrote ${saved.path}`,
          ...rows.map((r) => `${r.field.name}\t${r.field.kind}`),
          ...skipped.map((t) => `skipped ${t.tag}: ${t.reason}`),
        ].join("\n"),
      };
    }
    const given = flagStr(args, "values");
    if (!given) throw new CliError(EXIT.usage, "template fill needs --values");
    return withTempFolder(async (temp) => {
      const modules = await moduleFields(cwd, doc);
      const values = splitValues(cwd, given, (name) => modules.has(name));
      const s = await filled(ctx, doc, values, temp);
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
      return {
        json: { ...saved, fields: await fields(s) },
        text: `wrote ${saved.path}`,
      };
    });
  },
};
