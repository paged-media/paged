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

// What paged-node leaves to the native `paged` (docs/adr/PM-0026, extensions
// ADR 1119). The native program is the one application host; this one hosts
// JavaScript plug-ins. So:
//
//   · a verb both have runs there when no plug-in is asked for: the same
//     arguments, the same streams, its exit status (`nativeCommand`);
//   · with plug-ins, the JavaScript host loads the document and lets them do
//     their part, and the native program writes the file, the package or the
//     report from the `.paged` that results (`runOver`).
//
// Links, fonts and colour profiles are the native program's to find: the
// options that name them are passed on unread, and the document's own folder
// goes with them, since the `.paged` handed over lies in a temporary one.

import { spawn, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import type { Readable } from "node:stream";

import { nativeBinary, runNative } from "../../../packages/paged/bin/native.js";

import { movedOption, type OptionSpec } from "./args";
import { BIN, CliError, EXIT } from "./errors";
import type { NativeCommand } from "./native-options";
import { readNativeOptions } from "./native-options" with { type: "macro" };
import type { Verb } from "./verbs";

/** The options of `paged export`, `package` and `preflight`. */
export const NATIVE_OPTIONS: Readonly<
  Record<NativeCommand, readonly OptionSpec[]>
> = readNativeOptions();

/** What a verb that writes with `-o` passes on: the options of `paged
 *  export` but its `--out` and `--format`, which the verb has itself. */
export const WRITE_OPTIONS: readonly OptionSpec[] =
  NATIVE_OPTIONS.export.filter((o) => o.name !== "out" && o.name !== "format");

/** Runs the native `paged` on the caller's streams; its exit status. */
export type NativeRunner = (args: readonly string[]) => Promise<number>;

const unavailable = (err: unknown): never => {
  throw new CliError(
    EXIT.usage,
    `the native paged is not available: ${(err as Error).message}`,
  );
};

/** This process's streams are the native program's. */
export const inheritNative: NativeRunner = (args) =>
  runNative(args).catch(unavailable);

export interface Captured {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run the native `paged` and keep what it says. */
export async function captureNative(
  args: readonly string[],
  cwd: string,
): Promise<Captured> {
  const child = await new Promise<
    ChildProcessByStdio<null, Readable, Readable>
  >((started, failed) => {
    const c = spawn(nativeBinary(), args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    c.once("spawn", () => started(c)).once("error", failed);
  }).catch(unavailable);
  const said = { stdout: "", stderr: "" };
  for (const stream of ["stdout", "stderr"] as const)
    child[stream]
      .setEncoding("utf8")
      .on("data", (text: string) => (said[stream] += text));
  const [code, signal] = (await once(child, "close")) as [
    number | null,
    string | null,
  ];
  if (code === null)
    throw new CliError(
      EXIT.failed,
      `paged ${args[0]} was ended by ${signal}: ${said.stderr.trim()}`,
    );
  return { code, ...said };
}

/** What a run that had to succeed answered: its words on stderr go to `say`,
 *  and a failure is this program's, with the native program's reason. */
export function must(
  { code, stdout, stderr }: Captured,
  command: string,
  say: (text: string) => void,
): string {
  const words = stderr.trim();
  if (code !== 0)
    throw new CliError(
      code === 2 ? EXIT.usage : EXIT.failed,
      `paged ${command}: ${words.replace(/^error: /i, "") || `exit ${code}`}`,
    );
  if (words) say(words);
  return stdout;
}

/** A folder of this run's own, gone when `use` settles. */
export async function withTempFolder<T>(
  use: (folder: string) => Promise<T>,
): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), "paged-node-"));
  try {
    return await use(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The arguments that name `file`, a temporary copy of the document at
 *  `docPath`: the file, and the folders its links and fonts are looked for
 *  in, which are the ones beside the document itself. */
export function standIn(file: string, docPath: string | null): string[] {
  if (!docPath) return [file];
  const folder = dirname(docPath);
  const fonts = join(folder, "Document fonts");
  return [
    file,
    `--link-folder=${folder}`,
    ...(existsSync(fonts) ? [`--font-folder=${fonts}`] : []),
  ];
}

/** Run `paged <command>` on a document: a temporary `.paged` file of its own
 *  name (`standIn`), which what the program says calls by the document's. */
export function runOver(
  bytes: Uint8Array,
  docPath: string | null,
  cwd: string,
  command: NativeCommand,
  options: readonly string[],
): Promise<Captured> {
  return withTempFolder(async (folder) => {
    const name = docPath ? basename(docPath, extname(docPath)) : "document";
    const file = join(folder, `${name}.paged`);
    writeFileSync(file, bytes);
    const said = await captureNative(
      [command, ...standIn(file, docPath), ...options],
      cwd,
    );
    // As it stands and as JSON spells it (a Windows path differs).
    const own = docPath ?? name;
    const inJson = (path: string) => JSON.stringify(path).slice(1, -1);
    const named = (text: string) =>
      text
        .replaceAll(inJson(file), () => inJson(own))
        .replaceAll(file, () => own);
    return {
      code: said.code,
      stdout: named(said.stdout),
      stderr: named(said.stderr),
    };
  });
}

/** The first of the native program's options given that this one has no use
 *  for itself (it sets text in the same fallback face). */
export const nativeOnly = (args: { native: readonly string[] }) =>
  args.native
    .map((a) => a.replace(/=.*$/s, ""))
    .find((name) => name !== "--font" && name !== "--no-default-font");

// ------------------------------------------------- the verbs both have

/** `argv` without the options that choose plug-ins, and whether they choose
 *  any: `--no-plugins`, then `--plugins`, then PAGED_PLUGINS (the rule of
 *  src/plugins.ts). What follows a `--` is not read. */
function pluginChoice(
  argv: readonly string[],
  env: Record<string, string | undefined>,
): { args: string[]; plugins: boolean } {
  const args: string[] = [];
  let named: string | undefined;
  let none = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      args.push(...argv.slice(i));
      break;
    }
    if (a === "--no-plugins") none = true;
    else if (a === "--plugins") named = argv[++i] ?? "";
    else if (a.startsWith("--plugins=")) named = a.slice("--plugins=".length);
    else args.push(a);
  }
  const chosen = none ? "" : (named ?? env["PAGED_PLUGINS"] ?? "");
  return { args, plugins: /[^\s,]/.test(chosen) };
}

export interface NativeCall {
  /** The native program's arguments. */
  args: string[];
  /** One line for stderr before it runs. */
  note?: string;
}

/** The native command `argv` runs instead of `verb`, or null when the verb
 *  runs in the JavaScript host: a plug-in is asked for, or only this program
 *  has the verb or its subcommand. */
export function nativeCommand(
  verb: Verb,
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
): NativeCall | null {
  if (!verb.native) return null;
  if (!verb.run) {
    // The native program's alone: it hosts no plug-in, asked for or not.
    const args = argv.filter((a) => a !== "--no-plugins");
    const ignored =
      args.length === argv.length && /[^\s,]/.test(env["PAGED_PLUGINS"] ?? "");
    return {
      args: [...verb.native, ...args],
      ...(ignored
        ? {
            note: `PAGED_PLUGINS is not used: \`paged ${verb.native.join(" ")}\` hosts no JavaScript plug-ins`,
          }
        : {}),
    };
  }
  const { args, plugins } = pluginChoice(argv, env);
  if (plugins) return null;
  const first = args.find((a) => !a.startsWith("-"));
  if (first !== undefined && verb.nodeOnly?.includes(first)) return null;
  return { args: [...verb.native, ...args] };
}

/** One line for who typed what this program used to take: where the thing
 *  went, after the native program refused `args` or did something else with
 *  them. Null: nothing to add. */
export function nativeHint(
  verb: Verb,
  args: readonly string[],
  code: number,
): string | null {
  const command = `\`paged ${verb.native?.join(" ")}\``;
  const names = new Set(
    args
      .filter((a) => a.startsWith("--"))
      .map((a) => a.slice(2).replace(/=.*$/s, "")),
  );
  const words = args.filter((a) => !a.startsWith("-"));
  if (code === EXIT.ok) {
    const at = args.findIndex((a) => a === "-o" || a === "--out");
    const out = at >= 0 ? (args[at + 1] ?? "") : "";
    const ext = extname(out).slice(1).toLowerCase();
    if (verb.name === "package" && ext === "zip")
      return `${out} is a folder: ${command} writes no archive`;
    if (
      verb.name === "export" &&
      ext !== "" &&
      !["pdf", "idml", "paged"].includes(ext) &&
      !names.has("format")
    )
      return `${out} is a PDF: ${command} writes .pdf, .idml and .paged; a plug-in's own format needs --plugins`;
    return null;
  }
  if (code !== EXIT.usage) return null;
  if (names.has("plugins")) return `${command} hosts no JavaScript plug-ins`;
  if (names.has("data") && verb.native?.[0] === "data")
    return `--data is the paged.data bundle's, loaded with --plugins; ${command} takes --source`;
  if (names.has("text") || names.has("content"))
    return `${command} answers text, and JSON with --json where it has it; --text and --content are the JavaScript host's (--plugins)`;
  if (names.has("engine-from"))
    return `${command} is its own engine; --engine-from is the JavaScript host's (--plugins)`;
  for (const name of names)
    if (movedOption(name)) return `--${name}${movedOption(name)}`;
  if (verb.name === "data" && extname(words[0] ?? "") !== "")
    return "a document's tables are the paged.data bundle's: add --plugins";
  if (verb.name === "describe" && words.length > 0)
    return "a document's kinds and typed commands are `schema <doc>` and `commands <doc>`";
  if (verb.name === "get" && words.length === 2)
    return "name a path; every property of an object is `paged read element-properties`";
  if (verb.name === "invoke" && words[1]?.includes("."))
    return words[1].startsWith("core.")
      ? `the operation is \`${words[1].slice("core.".length)}\`, as \`paged ops\` lists it`
      : words[1].startsWith("paged.ml.")
        ? `${words[1]} is \`${BIN} ml ${words[1].slice("paged.ml.".length)}\``
        : words[1].startsWith("paged.")
          ? `${words[1]} is a command of the JavaScript host: call it from a script (\`${BIN} run\`)`
          : `${words[1]} is a plug-in's command: load the plug-in with --plugins`;
  return null;
}
