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

// `export`, `preflight` and `package` with plug-ins (without, they are the
// native program's, src/native.ts). The JavaScript host loads the document
// with its bundles, lets them settle what they hold and draw what only they
// can (a web frame, src/module-content.ts), and the native `paged` runs the
// command the user typed on the `.paged` that results: the same options, the
// same output, the same exit status as without plug-ins. Only a plug-in's
// own format is written here, by its exporter.

import { extname, join } from "node:path";

import { flagBool, flagStr, type ParsedArgs } from "./args";
import { CliError, EXIT } from "./errors";
import { withModuleContentDrawn } from "./module-content";
import {
  must,
  NATIVE_OPTIONS,
  nativeOnly,
  runOver,
  WRITE_OPTIONS,
} from "./native";
import type { NativeCommand } from "./native-options";
import { baseName, isNativeFormat, type CliSession } from "./session";
import type { Verb, VerbResult } from "./verbs";

/** Run `paged <command>` on the session's document as it stands; its answer
 *  is the verb's. */
async function handOver(
  s: CliSession,
  cwd: string,
  command: NativeCommand,
  options: readonly string[],
): Promise<VerbResult> {
  const { code, stdout, stderr } = await runOver(
    await s.paged(),
    s.docPath,
    cwd,
    command,
    options,
  );
  if (stderr.trim()) s.say(stderr.trimEnd());
  return { json: null, said: stdout.trimEnd(), exit: code };
}

/** `handOver` with the content only a plug-in draws baked into the pages. */
async function handOverDrawn(
  ...run: Parameters<typeof handOver>
): Promise<VerbResult> {
  const [s] = run;
  const { value, notes } = await withModuleContentDrawn(s, () =>
    handOver(...run),
  );
  notes.forEach(s.note);
  return value;
}

/** Those of the native options given that `paged export` takes for a file. */
const writeOptions = (args: ParsedArgs): string[] => {
  const names = new Set(WRITE_OPTIONS.map((o) => `--${o.name}`));
  return args.native.filter((a) => names.has(a.replace(/=.*$/s, "")));
};

export const exportVerb: Verb = {
  name: "export",
  native: ["export"],
  usage: "<doc>",
  summary:
    "write the document as .pdf, .idml or .paged (the native `paged export`, with its options), or in a plug-in's own format (its exporter's id or extension)",
  min: 1,
  max: 1,
  options: NATIVE_OPTIONS.export,
  reaches: ["commands", "invoke"],
  async run({ args, session, cwd }) {
    const [doc] = args.positionals as [string];
    const out = flagStr(args, "out");
    if (!out) throw new CliError(EXIT.usage, "export needs -o <file>");
    const format = flagStr(args, "format") ?? extname(out);
    const s = await session(doc);
    if (format === "" || isNativeFormat(format)) {
      const run = /^\.?(paged|idml)$/i.test(format) ? handOver : handOverDrawn;
      return run(s, cwd, "export", args.native);
    }
    const given = nativeOnly({ native: writeOptions(args) });
    if (given)
      throw new CliError(
        EXIT.usage,
        `${given} is an option of .pdf and .idml, not of the plug-in's format "${format}"`,
      );
    const done = await s.write(out, format);
    return {
      json: done,
      text: `wrote ${done.path} (${done.format}, ${done.bytes} bytes)`,
    };
  },
};

export const preflight: Verb = {
  name: "preflight",
  native: ["preflight"],
  usage: "<doc>",
  summary:
    "check the document against a profile (the native `paged preflight`, with its options); a web frame is checked as the PDF shows it",
  min: 1,
  max: 1,
  options: NATIVE_OPTIONS.preflight,
  reaches: ["commands", "invoke"],
  async run({ args, session, cwd }) {
    const s = await session(args.positionals[0]!);
    return handOverDrawn(s, cwd, "preflight", args.native);
  },
};

export const packageVerb: Verb = {
  name: "package",
  native: ["package"],
  usage: "<doc>",
  summary:
    "collect the document, its linked files and its fonts into one folder (the native `paged package`, with its options)",
  min: 1,
  max: 1,
  options: NATIVE_OPTIONS.package,
  reaches: ["commands", "invoke"],
  async run({ args, session, cwd }) {
    const [doc] = args.positionals as [string];
    const out = flagStr(args, "out");
    if (!out) throw new CliError(EXIT.usage, "package needs -o <folder>");
    const s = await session(doc);
    // The folder's `.paged` keeps the plug-ins' content as it is; only its PDF
    // is written from the pages with that content drawn.
    const done = await handOver(s, cwd, "package", args.native);
    if (done.exit === EXIT.ok && flagBool(args, "pdf")) {
      const { notes } = await withModuleContentDrawn(s, async (baked) => {
        if (baked === 0) return;
        must(
          await runOver(await s.paged(), s.docPath, cwd, "export", [
            ...writeOptions(args),
            "-o",
            join(out, `${baseName(doc)}.pdf`),
          ]),
          "export",
          s.say,
        );
      });
      notes.forEach(s.note);
    }
    return done;
  },
};
