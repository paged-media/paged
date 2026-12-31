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

// A template's fields that a module fills, in the editor and in `paged`
// (engine ADR 1548): the same values into the same fields read back the same,
// are refused in the same words and leave the same document, and `paged
// template check` finds nothing else changed. The fields are in
// `module-fields.ts`.
//
// It needs a `paged` binary (`PAGED_CLI_BIN`): without one it says
// `unavailable` and passes, unless `PAGED_REQUIRE_PAGED_CLI=1`.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TemplateFieldRef } from "@paged-media/plugin-api";

import { differing } from "./file-parts";
import { type FieldCase, FIELDS } from "./module-fields";
import {
  command,
  doors,
  editorOf,
  paged,
  ran,
  type Ran,
  REPO,
  start,
} from "./module-surfaces";
import { unavailable } from "./parity/doors";

const work = mkdtempSync(join(tmpdir(), "paged-surface-fields-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

interface Kind {
  kind: string;
  grants: string[];
}
const kinds: Kind[] = paged
  ? JSON.parse(command("template", "kinds", "--json")).kinds
  : [];

/** Run `source` on `doc` as an author, saved as `out`; what it said. */
function scripted(doc: string, source: string, out: string): string[] {
  const file = join(work, "fields.js");
  writeFileSync(file, source);
  const args = ["-o", out, "--role=author", "--no-system-fonts"];
  const said = command("script", doc, file, ...args);
  const lines = said.split("\n").filter((line) => line.startsWith("[log] "));
  return lines.map((line) => line.slice("[log] ".length));
}

const NAME = "field";

/** `doc` with the one field `field`. */
function templateOf(doc: string, { on, kind, def, grants }: FieldCase): string {
  const id = `media.paged.${kind}`;
  const permits = grants ?? kinds.find((k) => k.kind === id)!.grants;
  const module = { kind: id, grants: permits, def: def ?? null };
  const field = { name: NAME, kind: "module", module };
  const label = JSON.stringify({ v: 1, data: { field } });
  const out = join(work, "template.paged");
  const args = [on, "x-paged:template", label].map((a) => JSON.stringify(a));
  scripted(doc, `paged.setPluginMetadata(${args.join(", ")});`, out);
  return out;
}

type Bytes = (file: string) => Buffer;
const isFile = (value: unknown): value is { file: string } =>
  typeof (value as { file?: unknown } | null)?.file === "string";

/** What each value came to: what the field reads first, then after each
 *  value the problem it had, or null, and what the field reads. */
function native(template: string, values: unknown[], bytes: Bytes): Ran {
  const given = values.map((value) =>
    isFile(value)
      ? { name: value.file, bytes: bytes(value.file).toString("base64") }
      : value,
  );
  const out = join(work, "native.paged");
  const source = `
const say = (problem) => {
  const [row] = JSON.parse(paged.templateFields());
  console.log(JSON.stringify([problem, row.value ? row.value.value : null]));
};
say(null);
for (const value of ${JSON.stringify(given)}) {
  let problem = null;
  try { paged.fillTemplate([{ name: "${NAME}", value }]); }
  catch (e) { problem = JSON.parse(e.message.slice(e.message.indexOf("[")))[0].problem; }
  say(problem);
}
console.log("done");
`;
  return ran(scripted(template, source, out), readFileSync(out));
}

interface Row {
  targetId: string;
  field: { name: string; module: { kind: string; def?: unknown } };
}

async function editor(
  template: string,
  values: unknown[],
  bytes: Bytes,
): Promise<Ran> {
  const h = await editorOf(template);
  try {
    const { client } = h.host.editor;
    const role = { policy: { role: "filler" } };
    await client.send({ kind: "setSessionPolicy", payload: role } as never);
    const [row] = (await client.collection(
      "templateFields" as never,
    )) as unknown as Row[];
    const { kind, def } = row!.field.module;
    const ref = {
      name: NAME,
      targetId: row!.targetId,
      kind,
      def: def ?? null,
    } as TemplateFieldRef;
    const said: string[] = [];
    const say = async (problem: string | null) => {
      // A field that names nothing of the document says so in the form.
      const read = h.objects.readTemplateField(ref);
      const value = await read.then(
        (r) => r.value,
        () => null,
      );
      said.push(JSON.stringify([problem, value ?? null]));
    };
    await say(null);
    for (const value of values) {
      const given = isFile(value)
        ? { name: value.file, bytes: new Uint8Array(bytes(value.file)) }
        : value;
      const wrote = await h.objects.writeTemplateField(ref, given);
      await say(wrote.ok ? null : wrote.problem);
    }
    await h.willSave.fire({ format: "paged" });
    return ran([...said, "done"], await h.host.documents.exportPaged());
  } finally {
    h.dispose();
  }
}

/** What `paged template check` has against `filled`, null if nothing. */
function check(template: string, filled: string): string | null {
  const args = ["template", "check", template, filled, "--json"];
  try {
    command(...args, "--no-system-fonts");
    return null;
  } catch (e) {
    const { stdout, stderr } = e as { stdout: string; stderr: string };
    return stdout || stderr;
  }
}

/** The kinds a field here was filled of. */
const filled = new Set<string>();

describe.skipIf(!paged)("a module's fields are one implementation", () => {
  for (const [name, cases] of Object.entries(FIELDS))
    test(
      name,
      async () => {
        const doc = join(work, "made.paged");
        const make = `${doors(cases.files)}
(${cases.make})(m).then((items) => console.log(JSON.stringify(items)), (e) => console.log("threw " + e.message));
`;
        const said = scripted(start(cases, work), make, doc);
        const last = said.at(-1)!;
        if (!last.startsWith("{")) throw new Error(said.join("\n"));
        const bytes: Bytes = (file) =>
          readFileSync(join(REPO, cases.files![file] as string));
        const wrong: unknown[] = [];
        for (const field of cases.fields(JSON.parse(last))) {
          const template = templateOf(doc, field);
          const there = native(template, field.values, bytes);
          const here = await editor(template, field.values, bytes);
          const what = `${field.on} ${field.kind} ${JSON.stringify(field.def)}`;
          const given = ["(at first)", ...field.values];
          here.said.forEach((answer, i) => {
            const [problem, reads] = JSON.parse(answer);
            if (i > 0 && !problem && reads !== null)
              filled.add(`media.paged.${field.kind}`);
            if (answer !== there.said[i])
              wrong.push({
                what,
                value: given[i],
                editor: answer,
                paged: there.said[i],
              });
          });
          const parts = differing(here.document, there.document);
          if (parts.length > 0) wrong.push({ what, parts });
          const checked = check(template, join(work, "native.paged"));
          if (checked) wrong.push({ what, checked });
        }
        expect(wrong).toEqual([]);
      },
      300_000,
    );

  test("every kind is filled", () => {
    const all = kinds.map(({ kind }) => kind);
    expect(all.filter((kind) => !filled.has(kind))).toEqual([]);
  });
});

if (!paged)
  test("the native program", () =>
    unavailable("paged", "PAGED_CLI_BIN is not set"));
