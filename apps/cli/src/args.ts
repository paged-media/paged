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

// A strict argument parser driven by the verb table: an unknown flag, a
// missing flag value or a wrong positional count is a usage error (exit 2).

import { CliError, EXIT } from "./errors";

export interface OptionSpec {
  /** Long name without dashes (`out`). */
  name: string;
  short?: string;
  /** Takes a value (`--out file`) vs a boolean switch. */
  value?: string;
  /** May repeat (values collect into an array). */
  repeat?: boolean;
  help: string;
  /** The native `paged` reads it: kept in `ParsedArgs.native` as given, for
   *  the command the verb hands its document to (src/native.ts). */
  native?: true;
}

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | string[] | boolean>;
  /** The native `paged`'s options, in the order given. */
  native: string[];
  /** Everything after `--` (passed to `run` scripts). */
  rest: string[];
}

/** The options paged-node had before the native `paged` wrote its files, and
 *  what to use instead. */
const MOVED: Readonly<Record<string, string>> = {
  "pdf-standard": "it is --standard, as in `paged export`",
  "pdf-flattener": "it is --flattener, as in `paged export`",
  "no-save": "nothing is written without -o, so leave it out",
  option: "the PDF options are those of `paged export`, by name",
  via: "`paged export` writes every PDF; a plug-in's exporter is named by --format",
  core: "`paged export` writes every PDF",
};

/** What became of an option this program no longer takes: `: …`, or "". */
export const movedOption = (name: string): string =>
  MOVED[name] ? `: ${MOVED[name]}` : "";

export function parseArgs(
  argv: readonly string[],
  specs: readonly OptionSpec[],
): ParsedArgs {
  const out: ParsedArgs = { positionals: [], flags: {}, native: [], rest: [] };
  const byLong = new Map(specs.map((s) => [s.name, s]));
  const byShort = new Map(
    specs.filter((s) => s.short).map((s) => [s.short!, s]),
  );
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      out.rest = argv.slice(i + 1);
      break;
    }
    let spec: OptionSpec | undefined;
    let inline: string | undefined;
    if (a.startsWith("--")) {
      const [name, v] = a.slice(2).split(/=(.*)/s, 2) as [
        string,
        string | undefined,
      ];
      spec = byLong.get(name);
      inline = v;
      if (!spec)
        throw new CliError(
          EXIT.usage,
          `unknown option --${name}${movedOption(name)}`,
        );
    } else if (a.startsWith("-") && a.length === 2 && !/^-\d$/.test(a)) {
      spec = byShort.get(a.slice(1));
      if (!spec) throw new CliError(EXIT.usage, `unknown option ${a}`);
    } else {
      out.positionals.push(a);
      continue;
    }
    if (!spec.value) {
      if (inline !== undefined)
        throw new CliError(EXIT.usage, `--${spec.name} takes no value`);
      out.flags[spec.name] = true;
      if (spec.native) out.native.push(`--${spec.name}`);
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined)
      throw new CliError(
        EXIT.usage,
        `--${spec.name} needs a value (${spec.value})`,
      );
    if (spec.native) out.native.push(`--${spec.name}=${value}`);
    if (spec.repeat) {
      const prev = out.flags[spec.name];
      out.flags[spec.name] = [...(Array.isArray(prev) ? prev : []), value];
    } else {
      out.flags[spec.name] = value;
    }
  }
  return out;
}

export const flagStr = (a: ParsedArgs, name: string): string | undefined => {
  const v = a.flags[name];
  return typeof v === "string" ? v : undefined;
};
export const flagBool = (a: ParsedArgs, name: string): boolean =>
  a.flags[name] === true;
export const flagList = (a: ParsedArgs, name: string): string[] => {
  const v = a.flags[name];
  return Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
};
export function flagNumber(
  a: ParsedArgs,
  name: string,
  fallback: number,
): number {
  const v = flagStr(a, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (v.trim() === "" || !Number.isFinite(n))
    throw new CliError(EXIT.usage, `--${name}: "${v}" is not a number`);
  return n;
}
