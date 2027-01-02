/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The config of an embedded editor, read as data from outside (editor ADR
// 1253, amendment of 2026-12-30): `createEditor` runs it before anything
// loads, a framed editor's bridge through `createEditor`, so both answer
// alike. An option the editor knows must have a value it can use, else the
// config is refused (`invalidConfig`, `unknownRole`), because an option that
// is quietly dropped is often one that takes something away. An option it
// does not know is reported and left alone: a newer host may send it.

import { closestName } from "@paged-media/helpers";
import { DIRECTORY_ENTRIES } from "@paged-media/shell";

import type { EditorConfig } from "./create-editor";
import { diagnostic, type Diagnostic } from "./diagnostics";
import { ROLES, invalidConfig, unknownRole } from "./errors";
import { HOST_ACTIONS } from "./protocol";

/** The longest delay `setTimeout` takes; a longer one fires at once. */
const LONGEST_MS = 2 ** 31 - 1;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The bytes a host hands over: a `Uint8Array`, or an `ArrayBuffer` (what
 *  `response.arrayBuffer()` gives) as one; null for anything else. By tag,
 *  not `instanceof`: a host may pass another window's. */
export function bytesOf(value: unknown): Uint8Array | null {
  const tag = Object.prototype.toString.call(value);
  if (tag === "[object Uint8Array]") return value as Uint8Array;
  if (tag === "[object ArrayBuffer]" || tag === "[object SharedArrayBuffer]")
    return new Uint8Array(value as ArrayBuffer);
  return null;
}

/** What each option takes, and how to say so. */
const TAKES: {
  readonly [K in keyof Required<EditorConfig>]: readonly [
    (v: unknown) => boolean,
    string,
  ];
} = {
  // The two with a refusal of their own: the profile's comes after this
  // check (profiles/refuse.ts), the role's below.
  profile: [() => true, ""],
  role: [() => true, ""],
  document: [isObject, "a file: { bytes, name }"],
  seed: [isString, "a seed's name"],
  sample: [isString, "a sample's id"],
  samplesUrl: [isString, "the catalog's address"],
  files: [
    (v) => v === "paged" || v === "application",
    '"paged" or "application"',
  ],
  actions: [isObject, "an object of functions (save, submit, …)"],
  values: [isObject, "an object of field names and values"],
  jobId: [isString, "a text"],
  product: [isString, "a text"],
  hostTimeoutMs: [
    (v) => typeof v === "number" && v > 0,
    "a number of milliseconds above 0 (Infinity for no limit)",
  ],
  permissions: [isObject, "an object of names and booleans"],
  services: [isObject, "an object: { assistant, models }"],
  settings: [isObject, "an object: { provided, managed, collaboration }"],
  locale: [isString, 'a language ("de")'],
  messages: [isObject, "an object of message keys and texts"],
  assetBase: [isString, "the address the editor's files are served from"],
  engineWasm: [isString, "the engine's address"],
  storage: [
    (v) =>
      v === "local" ||
      v === "memory" ||
      v === "none" ||
      (isObject(v) &&
        ["getItem", "setItem", "removeItem"].every(
          (m) => typeof v[m] === "function",
        )),
    '"memory", "local", "none" or a store with getItem, setItem and removeItem',
  ],
};

function isString(v: unknown): boolean {
  return typeof v === "string";
}

/** What `settings` holds. */
const SETTINGS = ["provided", "managed", "collaboration"];
/** What `services` holds. */
const SERVICES = ["assistant", "models"];

function unknown(
  option: string,
  name: string,
  known: Iterable<string>,
  what = "option",
): Diagnostic {
  const suggestion = closestName(name, known);
  return diagnostic(
    "unknownOption",
    `The ${what} "${name}" is not one the editor knows: ignored.${suggestion ? ` Did you mean "${suggestion}"?` : ""}`,
    { option, ...(suggestion ? { suggestion } : {}) },
  );
}

/**
 * A host's config as the editor uses it, and what in it the editor does not
 * know. `null` and `undefined` are an absent option. Throws an
 * `EditorError` (`invalidConfig`, `unknownRole`) for a value it cannot use.
 */
export function checkConfig(input: unknown): {
  readonly config: EditorConfig;
  readonly diagnostics: readonly Diagnostic[];
} {
  if (input === undefined || input === null)
    return { config: {}, diagnostics: [] };
  if (!isObject(input)) throw invalidConfig("config", "an object of options");
  const diagnostics: Diagnostic[] = [];
  const config: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    if (!Object.hasOwn(TAKES, name)) {
      diagnostics.push(unknown(name, name, Object.keys(TAKES)));
      continue;
    }
    const [takes, expected] = TAKES[name as keyof typeof TAKES];
    if (!takes(value)) throw invalidConfig(name, expected);
    config[name] = value;
  }

  const { role, document, hostTimeoutMs, actions, services, settings } = config;
  if (role !== undefined) assertRole(role);
  if (document !== undefined) {
    const file = document as Record<string, unknown>;
    const bytes = bytesOf(file.bytes);
    if (!bytes)
      throw invalidConfig(
        "document.bytes",
        "the file's bytes: a Uint8Array or an ArrayBuffer",
      );
    config.document = { ...file, bytes };
  }
  if (typeof hostTimeoutMs === "number")
    config.hostTimeoutMs = Math.min(hostTimeoutMs, LONGEST_MS);
  if (actions !== undefined)
    for (const [name, action] of Object.entries(actions as object)) {
      if (action === undefined || action === null) continue;
      if (!(HOST_ACTIONS as readonly string[]).includes(name))
        diagnostics.push(
          unknown(`actions.${name}`, name, HOST_ACTIONS, "action"),
        );
      else if (typeof action !== "function")
        throw invalidConfig(`actions.${name}`, "a function");
    }
  if (services !== undefined)
    for (const name of Object.keys(services as object))
      if (!SERVICES.includes(name))
        diagnostics.push(
          unknown(`services.${name}`, name, SERVICES, "service"),
        );
  if (settings !== undefined) {
    const known = settings as Record<string, unknown>;
    for (const name of Object.keys(known))
      if (!SETTINGS.includes(name))
        diagnostics.push(
          unknown(`settings.${name}`, name, SETTINGS, "key of settings"),
        );
    if (known.provided != null) {
      if (!isObject(known.provided))
        throw invalidConfig(
          "settings.provided",
          "an object of setting ids and { value, locked }",
        );
      const ids = DIRECTORY_ENTRIES.map((e) => e.id);
      for (const id of Object.keys(known.provided))
        if (!ids.includes(id))
          diagnostics.push(
            unknown(`settings.provided.${id}`, id, ids, "setting"),
          );
    }
  }
  return { config: config as EditorConfig, diagnostics };
}

/** Refuse a role that is none (`unknownRole`). */
export function assertRole(role: unknown): void {
  if ((ROLES as readonly unknown[]).includes(role)) return;
  throw unknownRole(
    role,
    typeof role === "string" ? closestName(role, ROLES) : null,
  );
}

/** The language the editor starts in: the config's, else the one the host's
 *  settings provide, else English. `de_DE` is read as `de-DE`. */
export function localeOf(
  config: Pick<EditorConfig, "locale" | "settings">,
): string {
  const provided = config.settings?.provided?.["paged.locale"];
  const chosen =
    config.locale ?? (provided && "value" in provided ? provided.value : null);
  return typeof chosen === "string" && chosen !== ""
    ? chosen.replaceAll("_", "-")
    : "en";
}
