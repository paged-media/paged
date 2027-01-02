#!/usr/bin/env node
// `paged-plugin`, the bin of @paged-media/plugin-sdk (it was the
// @paged-media/plugin-cli package until PM-0008) —
// `paged-plugin init [dir]` and `paged-plugin validate <manifest.json>`.
//
// `init` writes a minimal extension into a new (or empty) directory: a
// manifest, one bundle with one command, an activation test over the SDK's
// own doubles (`node --test`, no test framework), a tsconfig and a
// package.json whose one dependency is this package, at this package's
// version (PM-0008, amendment 3: types from `@paged-media/plugin-sdk/api`,
// values from `@paged-media/plugin-sdk`). It refuses to overwrite a file.
//
// Plain ESM, zero dependencies, no build step: the published package ships
// this file as it is. Validates a plugin manifest against the contract in
// plugin-api's `src/manifest.schema.json` — hand-rolled checks
// rather than a generic JSON-schema engine, so the CLI stays
// dependency-free; the schema file remains the formal artifact and
// the two are kept in sync by the checks below mirroring it 1:1.
//
// Beyond the schema, `validate` enforces the namespace rule (every
// contributed tool/command id starts with `<manifest.id>.`) and that
// referenced `*.panel.json` files exist relative to the manifest.
//
// ADR 323 — `contributes.objectModel`: a kind with no schema rows, a row
// whose type is not a ValueType, and a typed command with no `args` FAIL.
// Untyped commands (a `contributes.commands` id that declares no arguments,
// with no typed twin in `contributes.objectModel.commands`) are the
// migration debt: a shrink-only baseline (`untyped-commands.baseline.json`,
// shipped beside this file) lists them per plugin. For a plugin in the
// baseline, a NEW untyped command fails and a baseline entry that is no
// longer untyped warns ("shrink the baseline"); for a plugin not in it,
// untyped commands warn. `--untyped-baseline <file>` points at another
// baseline. Its `byHand` names, per plugin, the commands on what a person has
// selected or looks at, each with what a script uses instead.
// `paged-plugin untyped <manifest...>` prints a baseline.
//
// ADR 326 — the module door. A wasm artifact may carry `integrity`
// (`sha384-…`); `validate` fails a stamp that does not match the file next
// to the manifest. `paged-plugin integrity <bundle-dir>` stamps (or, with
// `--check`, verifies) every declared artifact. `paged-plugin modules-upload
// <bundle-dir>` puts the declared artifacts on the module host
// (`https://modules.paged.media/<package>/<version>/<path in package>`,
// R2 bucket `paged-modules`), brotli-compressed and immutable, skipping what
// is already there and skipping cleanly without CLOUDFLARE_API_TOKEN.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import process from "node:process";

const ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
// The ranges the host reads, and what it says of another one. Both are
// version.ts's (API_RANGE_PATTERN, notAnApiRange), written out here because
// this CLI has no build step; plugin-sdk/test/api-range.spec.ts holds them
// equal, and the schema's pattern with them.
const API_RANGE_PATTERN = /^(\*|\^?\d+\.\d+(\.\d+)?)$/;
const notAnApiRange = (range) =>
  `"${range}" is not a range Paged reads: write "^0.2" (any 0.2.x), ` +
  `"^0.2.5" (0.2.5 or a later 0.2.x), an exact version, or "*"`;
// The closed capability vocabularies below are PROJECTIONS of the enums in
// plugin-api `manifest.schema.json` (the single source of truth, ADR 019). They
// stay hand-mirrored here because this CLI is zero-dep and runs standalone — but
// plugin-sdk/test/capability-vocabulary.spec.ts now GATES them against the schema,
// so drift fails CI. Change a vocabulary in the schema first, then mirror here.
const RENDERING = new Set([
  "sceneLayer",
  "overlay",
  "hitTest",
  "resourceProvider",
  "viewSurface",
]);
const CLIPBOARD = new Set(["none", "vector", "full"]);
const ML_CAPABILITIES = new Set([
  "segment",
  "matting",
  "inpaint",
  "superres",
  "landmarks",
  "generate",
  "edit",
]);
const SCOPES = new Set(["broad", "scoped"]);
// K-13 — `doubleClick` is the ONE entry gesture for canvas content.
// See EditContextContribution.entry: a user learns "double-click to go
// inside" once and it must hold for every plugin. "command" was removed
// (declared, never implemented, zero users).
const ENTRIES = new Set(["doubleClick"]);
const BAKED_FALLBACKS = new Set(["group", "rectangle", "raster"]);
const WASM_PURPOSES = new Set(["layout", "codec", "compute", "engine"]);
// GPU (WebGPU) realm vocabulary (I-07 / C-1 Stage B realm-local; ADR-018).
// "bundle" = the plugin uses WebGPU in its own JS realm (DECLARE-ONLY; no
// device handed). "shared" is RESERVED for the future host-device-sharing
// path and rejected today (the zero-copy walls — Vello external-texture +
// cross-realm device transfer — are unlifted; ADR-018).
const GPU_REALMS = new Set(["bundle"]);
const GPU_REALMS_RESERVED = new Set(["shared"]);
// Asset-store kinds. "fonts" gates getFontFace (W-06); "images" gates
// getPlacedImage (C-5 / I-04 — OPEN since core v42; the former v2
// reservation is honored). Mirrors AssetKind in plugin-api.
const ASSET_KINDS = new Set(["fonts", "images"]);
const ASSET_KINDS_RESERVED = new Set([]);

// WASM packaging budgets (W-07). Keep in sync with the host loader's
// WASM_BUDGETS in plugin-sdk/src/wasm-bundle-loader.ts and the schema's
// `maxBytes` maximum (100 MB) — the CLI hand-mirrors the contract.
//
// 2026-08-19 (maintainer decision): the budget is now 100 MB for the WHOLE
// APP including every plugin, not a set of per-thing ceilings. This CLI
// validates ONE manifest, so it cannot see the app total — the app-wide gate
// lives in the editor (scripts/wasm-budget.mjs, its `checks` CI job). These
// three keep the same value as the envelope: they are a hard upper stop and
// something for a manifest `maxBytes` to tighten, not the governance.
// KEEP IN SYNC with plugin-sdk WASM_BUDGETS.
const WASM_MAX_ARTIFACT_BYTES = 100 * 1000 * 1000;
const WASM_MAX_ENGINE_ARTIFACT_BYTES = 100 * 1000 * 1000; // D-07b purpose:"engine"
const WASM_MAX_TOTAL_BYTES = 100 * 1000 * 1000; // declared total, one bundle

// Bundle-relative wasm path: no leading slash, no `..` segment, .wasm.
const WASM_PATH_OK = /^(?!\/)(?!.*\.\.).+\.wasm$/;
// Subresource Integrity (ADR 326): one `<alg>-<base64 digest>` token.
const SRI_OK = /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/;

/** The SRI token of `bytes` under `alg` (`sha256` | `sha384` | `sha512`). */
function sri(alg, bytes) {
  return `${alg}-${createHash(alg).update(bytes).digest("base64")}`;
}

// Worker budgets (K-3 / S-07). Keep in sync with WORKER_BUDGETS in
// plugin-sdk/src/host-impl.ts and the schema — the CLI hand-mirrors them.
const WORKERS_MAX = 8; // hard worker-count cap (min(declared, hwConcurrency, 8))
const WORKERS_MAX_SHARED_BYTES = 268435456; // 256 MiB per-bundle SAB ceiling

function fail(msg) {
  console.error(`error: ${msg}`);
  process.exit(1);
}

function usage() {
  console.error(
    "usage: paged-plugin init [dir] [--id <reverse.dns.id>] [--name <name>]\n" +
      "       paged-plugin validate <manifest.json> [--untyped-baseline <file>]\n" +
      "       paged-plugin untyped <manifest.json...>\n" +
      "       paged-plugin integrity <bundle-dir|manifest.json> [--check]\n" +
      "       paged-plugin modules-upload <bundle-dir|manifest.json> [--dry-run]",
  );
  process.exit(2);
}

function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

// ── object model (ADR 323) ───────────────────────────────────────
// Hand-mirrors ADR 132's ValueType (plugin-api object-model.ts) and the
// SDK's checkValueType — plugin-sdk/test/object-model-cli.spec.ts gates
// this list against VALUE_TYPE_KINDS.
const VALUE_TYPE_KINDS = new Set([
  "bool",
  "number",
  "length",
  "color",
  "enum",
  "text",
  "ref",
  "bounds",
  "transform",
  "point",
  "bytes",
  "asset",
  "list",
  "map",
  "struct",
]);
const KIND_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
// Mirrors the SDK's ROW_PATH (object-schema.ts): dotted names, each with
// optional bracket segments; `[]` marks an indexed row (`points[]`).
const ROW_PATH =
  /^[A-Za-z_][A-Za-z0-9_-]*(\[[^\][]*\])*(\.[A-Za-z_][A-Za-z0-9_-]*(\[[^\][]*\])*)*$/;

function checkValueType(t, at) {
  if (typeof t !== "object" || t === null || Array.isArray(t))
    return `${at} must be a ValueType object`;
  if (!VALUE_TYPE_KINDS.has(t.kind))
    return `${at}.kind "${t.kind}" is not a ValueType`;
  if (
    t.kind === "enum" &&
    (!isStringArray(t.members) || t.members.length === 0)
  )
    return `${at}: an enum needs a non-empty members[]`;
  if (t.kind === "ref" && (typeof t.to !== "string" || t.to.length === 0))
    return `${at}: a ref needs "to"`;
  if (t.kind === "list" || t.kind === "map")
    return checkValueType(t.of, `${at}.of`);
  if (t.kind === "struct") {
    if (typeof t.fields !== "object" || t.fields === null)
      return `${at}: a struct needs fields`;
    for (const [name, ft] of Object.entries(t.fields)) {
      const e = checkValueType(ft, `${at}.fields.${name}`);
      if (e) return e;
      if (ft.optional !== undefined && ft.optional !== true)
        return `${at}.fields.${name}: optional must be true when present`;
    }
  }
  return null;
}

/** Inline value, or a bundle-relative JSON file. */
function loadRef(value, manifestDir, what, err) {
  if (typeof value !== "string") return value;
  const path = resolve(manifestDir, value);
  if (!existsSync(path)) {
    err(`${what}: file not found: ${value} (resolved ${path})`);
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    err(`${what}: invalid JSON in ${value}: ${e.message}`);
    return undefined;
  }
}

function validateObjectModel(manifest, manifestDir, err) {
  const om = manifest.contributes?.objectModel;
  if (om === undefined) return;
  if (typeof om !== "object" || om === null || Array.isArray(om)) {
    err(`"contributes.objectModel" must be an object`);
    return;
  }
  for (const key of Object.keys(om)) {
    if (!["kinds", "commands", "templateFields"].includes(key))
      err(`unknown objectModel key "${key}"`);
  }
  if (!Array.isArray(om.kinds)) {
    err(`"contributes.objectModel.kinds" must be an array`);
  } else {
    const seenKinds = new Set();
    for (const k of om.kinds) {
      if (
        typeof k !== "object" ||
        k === null ||
        typeof k.kind !== "string" ||
        !KIND_NAME.test(k.kind)
      ) {
        err(`each objectModel kind needs { kind: <name>, title, schema }`);
        continue;
      }
      const at = `object kind "${k.kind}"`;
      if (seenKinds.has(k.kind)) err(`${at} is declared twice`);
      seenKinds.add(k.kind);
      if (typeof k.title !== "string") err(`${at} needs a title`);
      if (k.schema === undefined) {
        err(`${at} has no schema`);
        continue;
      }
      const rows = loadRef(k.schema, manifestDir, `${at} schema`, err);
      if (rows === undefined) continue;
      if (!Array.isArray(rows) || rows.length === 0) {
        err(`${at} has no schema rows`);
        continue;
      }
      const paths = new Set();
      for (const [i, row] of rows.entries()) {
        if (
          typeof row !== "object" ||
          row === null ||
          typeof row.path !== "string" ||
          row.path.length === 0
        ) {
          err(`${at} schema[${i}] needs a path`);
          continue;
        }
        if (paths.has(row.path))
          err(`${at} schema path "${row.path}" is repeated`);
        if (!ROW_PATH.test(row.path))
          err(
            `${at} schema path "${row.path}" is not a row path (dotted names; an indexed segment is written name[])`,
          );
        paths.add(row.path);
        const e = checkValueType(row.type, `${at} schema[${row.path}].type`);
        if (e) err(e);
        if (
          row.access !== undefined &&
          !["readWrite", "readOnly", "derived"].includes(row.access)
        ) {
          err(
            `${at} schema[${row.path}].access must be readWrite|readOnly|derived`,
          );
        }
      }
    }
  }
  if (om.commands !== undefined) {
    if (!Array.isArray(om.commands)) {
      err(`"contributes.objectModel.commands" must be an array`);
      return;
    }
    const ns = typeof manifest.id === "string" ? `${manifest.id}.` : null;
    for (const c of om.commands) {
      if (typeof c !== "object" || c === null || typeof c.id !== "string") {
        err(`each typed command needs { id, title, args }`);
        continue;
      }
      const at = `typed command "${c.id}"`;
      if (ns && !c.id.startsWith(ns))
        err(`${at} must be namespaced under "${ns}"`);
      if (typeof c.title !== "string") err(`${at} needs a title`);
      if (c.args === undefined) {
        err(`${at} has no args schema`);
      } else {
        const args = loadRef(c.args, manifestDir, `${at} args`, err);
        if (args !== undefined) {
          const e = checkValueType(args, `${at}.args`);
          if (e) err(e);
        }
      }
      if (c.result !== undefined) {
        const result = loadRef(c.result, manifestDir, `${at} result`, err);
        if (result !== undefined) {
          const e = checkValueType(result, `${at}.result`);
          if (e) err(e);
        }
      }
    }
  }
  if (om.templateFields !== undefined) {
    if (!Array.isArray(om.templateFields)) {
      err(`"contributes.objectModel.templateFields" must be an array`);
      return;
    }
    const ns = typeof manifest.id === "string" ? `${manifest.id}.` : null;
    const seen = new Set();
    for (const f of om.templateFields) {
      if (typeof f !== "object" || f === null || typeof f.kind !== "string") {
        err(`each template field kind needs { kind, title }`);
        continue;
      }
      const at = `template field kind "${f.kind}"`;
      if (ns && !f.kind.startsWith(ns))
        err(`${at} must be namespaced under "${ns}"`);
      if (seen.has(f.kind)) err(`${at} is declared twice`);
      seen.add(f.kind);
      if (typeof f.title !== "string") err(`${at} needs a title`);
    }
  }
}

/** `contributes.commands` ids with no typed twin in objectModel.commands. */
function untypedCommands(manifest) {
  const all = isStringArray(manifest.contributes?.commands)
    ? manifest.contributes.commands
    : [];
  const typed = new Set(
    (Array.isArray(manifest.contributes?.objectModel?.commands)
      ? manifest.contributes.objectModel.commands
      : []
    ).map((c) => c?.id),
  );
  return all.filter((id) => !typed.has(id)).sort();
}

const DEFAULT_BASELINE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../untyped-commands.baseline.json",
);

function loadBaseline(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** The shrink-only migration gate (ADR 323). */
function checkUntyped(manifest, baseline, err, warn) {
  const untyped = untypedCommands(manifest);
  const listed = baseline?.plugins?.[manifest.id];
  if (!Array.isArray(listed)) {
    if (untyped.length > 0) {
      warn(
        `${untyped.length} command(s) declare no arguments: ${untyped.join(", ")}. ` +
          `They run from menus, shortcuts and the command palette, but ` +
          `scripts, the command line and other plugins do not see them. To ` +
          `offer one there, list its id and arguments under ` +
          `contributes.objectModel.commands and register it with ` +
          `host.contribute.objectModel`,
      );
    }
    return;
  }
  const byHand = baseline.byHand?.[manifest.id] ?? {};
  const allowed = new Set([...listed, ...Object.keys(byHand)]);
  for (const id of untyped) {
    if (!allowed.has(id))
      err(
        `command "${id}" declares no arguments and is not in the baseline: list it under contributes.objectModel.commands and register it with host.contribute.objectModel`,
      );
  }
  const still = new Set(untyped);
  for (const id of allowed) {
    if (!still.has(id))
      warn(
        `the baseline lists "${id}" as a command without declared arguments, but it declares them or is gone: remove it from untyped-commands.baseline.json`,
      );
  }
}

/** Collect schema violations; returns an array of error strings. */
function validateManifest(manifest, manifestDir) {
  const errors = [];
  const err = (m) => errors.push(m);

  if (
    typeof manifest !== "object" ||
    manifest === null ||
    Array.isArray(manifest)
  ) {
    return ["manifest must be a JSON object"];
  }

  const known = new Set([
    "id",
    "name",
    "version",
    "apiVersion",
    "publisher",
    "capabilities",
    "contributes",
  ]);
  for (const key of Object.keys(manifest)) {
    if (!known.has(key)) err(`unknown top-level key "${key}"`);
  }

  // Required identity fields.
  if (typeof manifest.id !== "string" || !ID_PATTERN.test(manifest.id)) {
    err(`"id" must match ${ID_PATTERN} (reverse-DNS, e.g. "media.paged.draw")`);
  }
  if (typeof manifest.name !== "string" || manifest.name.length === 0) {
    err(`"name" must be a non-empty string`);
  }
  if (
    typeof manifest.version !== "string" ||
    !SEMVER_PATTERN.test(manifest.version)
  ) {
    err(`"version" must be semver (got ${JSON.stringify(manifest.version)})`);
  }
  if (typeof manifest.apiVersion !== "string") {
    err(`"apiVersion" must be a string: the plugin API range, e.g. "^0.2"`);
  } else if (!API_RANGE_PATTERN.test(manifest.apiVersion)) {
    err(`"apiVersion" ${notAnApiRange(manifest.apiVersion)}`);
  }
  if ("publisher" in manifest && typeof manifest.publisher !== "string") {
    err(`"publisher" must be a string`);
  }

  // Capabilities.
  const caps = manifest.capabilities;
  if (caps !== undefined) {
    if (typeof caps !== "object" || caps === null) {
      err(`"capabilities" must be an object`);
    } else {
      for (const key of Object.keys(caps)) {
        if (
          ![
            "document",
            "rendering",
            "keybindings",
            "editContext",
            "assets",
            "storage",
            "network",
            "dataProviders",
            "data",
            "actions",
            "ml",
            "clipboard",
            "wasm",
            "workers",
            "secrets",
            "documents",
            "publication",
            "gpu",
          ].includes(key)
        ) {
          err(`unknown capability "${key}"`);
        }
      }
      // D-09: data-provider roles — publish/consume are category string arrays.
      if (caps.dataProviders !== undefined) {
        const dp = caps.dataProviders;
        if (typeof dp !== "object" || dp === null || Array.isArray(dp)) {
          err(`"capabilities.dataProviders" must be an object`);
        } else {
          for (const role of ["publish", "consume"]) {
            if (
              dp[role] !== undefined &&
              (!Array.isArray(dp[role]) ||
                !dp[role].every((c) => typeof c === "string"))
            ) {
              err(
                `"capabilities.dataProviders.${role}" must be an array of category strings`,
              );
            }
          }
        }
      }
      // The data and actions doors (extensions ADRs 343, 344): boolean roles.
      for (const [cap, roles] of [
        ["data", ["serve", "read", "write", "bind"]],
        ["actions", ["register", "run"]],
      ]) {
        const c = caps[cap];
        if (c === undefined) continue;
        if (typeof c !== "object" || c === null || Array.isArray(c)) {
          err(`"capabilities.${cap}" must be an object`);
          continue;
        }
        for (const k of Object.keys(c)) {
          if (!roles.includes(k))
            err(`unknown role "capabilities.${cap}.${k}" (${roles.join("|")})`);
          else if (typeof c[k] !== "boolean")
            err(`"capabilities.${cap}.${k}" must be a boolean`);
        }
      }
      // The ML doors (extensions ADR 1100): the capabilities a bundle uses.
      if (caps.ml !== undefined) {
        if (
          !Array.isArray(caps.ml) ||
          !caps.ml.every((c) => ML_CAPABILITIES.has(c))
        ) {
          err(
            `"capabilities.ml" entries must be ${[...ML_CAPABILITIES].join("|")}`,
          );
        }
      }
      const doc = caps.document;
      if (doc !== undefined) {
        if (typeof doc !== "object" || doc === null)
          err(`"capabilities.document" must be an object`);
        else {
          if (doc.read !== undefined && !SCOPES.has(doc.read))
            err(`"capabilities.document.read" must be broad|scoped`);
          if (doc.write !== undefined && !SCOPES.has(doc.write))
            err(`"capabilities.document.write" must be broad|scoped`);
          // ADR-021: host.nativeDocument gates — readNative (privileged native reads) / openNative (load a package).
          if (
            doc.readNative !== undefined &&
            typeof doc.readNative !== "boolean"
          )
            err(`"capabilities.document.readNative" must be a boolean`);
          if (
            doc.openNative !== undefined &&
            typeof doc.openNative !== "boolean"
          )
            err(`"capabilities.document.openNative" must be a boolean`);
        }
      }
      if (caps.rendering !== undefined) {
        if (
          !Array.isArray(caps.rendering) ||
          !caps.rendering.every((r) => RENDERING.has(r))
        ) {
          err(
            `"capabilities.rendering" entries must be ${[...RENDERING].join("|")}`,
          );
        }
      }
      // Asset-store kinds: "fonts" (W-06) | "images" (C-5, core v42).
      if (caps.assets !== undefined) {
        if (!Array.isArray(caps.assets)) {
          err(`"capabilities.assets" must be an array of asset kinds`);
        } else {
          for (const a of caps.assets) {
            if (ASSET_KINDS.has(a)) continue;
            if (ASSET_KINDS_RESERVED.has(a)) {
              err(
                `"capabilities.assets" entry "${a}" is reserved — ` +
                  `supported today: "fonts", "images" (W-06 / C-5)`,
              );
            } else {
              err(`"capabilities.assets" entries must be "fonts" or "images"`);
            }
          }
        }
      }
      // W3.10: the keybindings capability is the declaration for the
      // `contribute.keybinding` door (keybindings carry no id to list).
      if (
        caps.keybindings !== undefined &&
        typeof caps.keybindings !== "boolean"
      ) {
        err(`"capabilities.keybindings" must be a boolean`);
      }
      if (caps.editContext !== undefined && !isStringArray(caps.editContext)) {
        err(`"capabilities.editContext" must be a string array`);
      }
      // K-4 / S-08: persistent binary storage — { blob?: boolean, quotaBytes?: integer }.
      if (caps.storage !== undefined) {
        const s = caps.storage;
        if (typeof s !== "object" || s === null || Array.isArray(s)) {
          err(`"capabilities.storage" must be an object`);
        } else {
          const extra = Object.keys(s).filter(
            (k) => !["blob", "quotaBytes"].includes(k),
          );
          if (extra.length)
            err(`"capabilities.storage" unknown key(s): ${extra.join(", ")}`);
          if (s.blob !== undefined && typeof s.blob !== "boolean") {
            err(`"capabilities.storage.blob" must be a boolean`);
          }
          if (s.quotaBytes !== undefined && !Number.isInteger(s.quotaBytes)) {
            err(`"capabilities.storage.quotaBytes" must be an integer`);
          }
        }
      }
      // D-03: network is the legacy boolean OR a structured per-origin
      // declaration { origins: string[] | "consent", purpose?: string }. Reach
      // is always consent-gated at runtime; this is the OUTER allow-list bound.
      if (caps.network !== undefined) {
        const n = caps.network;
        if (typeof n === "boolean") {
          // ok — legacy shorthand
        } else if (typeof n === "object" && n !== null && !Array.isArray(n)) {
          const extra = Object.keys(n).filter(
            (k) => !["origins", "purpose"].includes(k),
          );
          if (extra.length)
            err(`"capabilities.network" unknown key(s): ${extra.join(", ")}`);
          if (n.origins === "consent") {
            // ok — no fixed allow-list; every reach runtime-consented
          } else if (Array.isArray(n.origins)) {
            for (const o of n.origins) {
              if (typeof o !== "string" || !/^https?:\/\/[^/]+$/.test(o)) {
                err(
                  `"capabilities.network.origins" entry "${o}" must be scheme://host[:port]`,
                );
              }
            }
          } else {
            err(
              `"capabilities.network.origins" must be a string[] or "consent"`,
            );
          }
          if (n.purpose !== undefined && typeof n.purpose !== "string") {
            err(`"capabilities.network.purpose" must be a string`);
          }
        } else {
          err(
            `"capabilities.network" must be a boolean or { origins, purpose }`,
          );
        }
      }
      if (caps.clipboard !== undefined && !CLIPBOARD.has(caps.clipboard)) {
        err(`"capabilities.clipboard" must be none|vector|full`);
      }
      // K-3 / S-07: worker spawn + SAB — { max: integer 1..8, sharedMemory?:
      // boolean, maxSharedBytes?: integer 1..256 MiB }.
      if (caps.workers !== undefined) {
        const w = caps.workers;
        if (typeof w !== "object" || w === null || Array.isArray(w)) {
          err(`"capabilities.workers" must be an object`);
        } else {
          const extra = Object.keys(w).filter(
            (k) => !["max", "sharedMemory", "maxSharedBytes"].includes(k),
          );
          if (extra.length)
            err(`"capabilities.workers" unknown key(s): ${extra.join(", ")}`);
          if (!Number.isInteger(w.max) || w.max < 1 || w.max > WORKERS_MAX) {
            err(
              `"capabilities.workers.max" must be an integer 1..${WORKERS_MAX}`,
            );
          }
          if (
            w.sharedMemory !== undefined &&
            typeof w.sharedMemory !== "boolean"
          ) {
            err(`"capabilities.workers.sharedMemory" must be a boolean`);
          }
          if (
            w.maxSharedBytes !== undefined &&
            (!Number.isInteger(w.maxSharedBytes) ||
              w.maxSharedBytes < 1 ||
              w.maxSharedBytes > WORKERS_MAX_SHARED_BYTES)
          ) {
            err(
              `"capabilities.workers.maxSharedBytes" must be an integer ` +
                `1..${WORKERS_MAX_SHARED_BYTES}`,
            );
          }
        }
      }
      // D-11 (rfc-credential-store): the host credential-store door —
      // { sources: boolean }. REFERENCE-ONLY; gates host.secrets (set/exists/
      // forget, NO get). Closed object vocabulary, hand-mirrors the schema.
      if (caps.secrets !== undefined) {
        const s = caps.secrets;
        if (typeof s !== "object" || s === null || Array.isArray(s)) {
          err(`"capabilities.secrets" must be an object`);
        } else {
          const extra = Object.keys(s).filter((k) => !["sources"].includes(k));
          if (extra.length)
            err(`"capabilities.secrets" unknown key(s): ${extra.join(", ")}`);
          if (typeof s.sources !== "boolean") {
            err(`"capabilities.secrets.sources" must be a boolean`);
          }
        }
      }
      // D-26: the documents door — { export?: boolean, open?: boolean }.
      // Gates host.documents (exportPaged / user-guarded open). Closed object
      // vocabulary, hand-mirrors the schema.
      if (caps.documents !== undefined) {
        const d = caps.documents;
        if (typeof d !== "object" || d === null || Array.isArray(d)) {
          err(`"capabilities.documents" must be an object`);
        } else {
          const extra = Object.keys(d).filter(
            (k) => !["export", "open"].includes(k),
          );
          if (extra.length)
            err(`"capabilities.documents" unknown key(s): ${extra.join(", ")}`);
          for (const k of ["export", "open"]) {
            if (d[k] !== undefined && typeof d[k] !== "boolean") {
              err(`"capabilities.documents.${k}" must be a boolean`);
            }
          }
        }
      }
      // ADR 1114: the publication door — { signOff?: boolean }. Closed
      // object vocabulary, hand-mirrors the schema.
      if (caps.publication !== undefined) {
        const p = caps.publication;
        if (typeof p !== "object" || p === null || Array.isArray(p)) {
          err(`"capabilities.publication" must be an object`);
        } else {
          const extra = Object.keys(p).filter((k) => k !== "signOff");
          if (extra.length)
            err(
              `"capabilities.publication" unknown key(s): ${extra.join(", ")}`,
            );
          if (p.signOff !== undefined && typeof p.signOff !== "boolean")
            err(`"capabilities.publication.signOff" must be a boolean`);
        }
      }
      // I-07 / C-1 Stage B (realm-local; ADR-018): the WebGPU usage
      // declaration — { realm: "bundle" }. DECLARE-ONLY (no device handed;
      // the bundle already has navigator.gpu in its own realm). Closed
      // vocabulary, hand-mirrors the schema. "shared" is RESERVED for the
      // future host-device-sharing path and rejected today.
      if (caps.gpu !== undefined) {
        const g = caps.gpu;
        if (typeof g !== "object" || g === null || Array.isArray(g)) {
          err(`"capabilities.gpu" must be an object`);
        } else {
          const extra = Object.keys(g).filter((k) => !["realm"].includes(k));
          if (extra.length)
            err(`"capabilities.gpu" unknown key(s): ${extra.join(", ")}`);
          if (g.realm === undefined) {
            err(`"capabilities.gpu.realm" is required (must be "bundle")`);
          } else if (!GPU_REALMS.has(g.realm)) {
            if (GPU_REALMS_RESERVED.has(g.realm)) {
              err(
                `"capabilities.gpu.realm" value "${g.realm}" is reserved — ` +
                  `host-device-sharing is deferred (ADR-018); only "bundle" ` +
                  `(realm-local WebGPU) validates today`,
              );
            } else {
              err(`"capabilities.gpu.realm" must be "bundle"`);
            }
          }
        }
      }
      // WASM packaging (W-07): declared-only artifacts, closed purpose
      // vocabulary, path-traversal rejected, per-artifact + total budget.
      const wasm = caps.wasm;
      if (wasm !== undefined) {
        if (!Array.isArray(wasm)) {
          err(`"capabilities.wasm" must be an array of artifacts`);
        } else {
          const seenNames = new Set();
          let declaredTotal = 0;
          for (let i = 0; i < wasm.length; i++) {
            const a = wasm[i];
            const at = `capabilities.wasm[${i}]`;
            if (typeof a !== "object" || a === null || Array.isArray(a)) {
              err(`${at} must be an object`);
              continue;
            }
            for (const k of Object.keys(a)) {
              if (
                !["name", "path", "purpose", "maxBytes", "integrity"].includes(
                  k,
                )
              ) {
                err(`${at} has unknown key "${k}"`);
              }
            }
            if (typeof a.name !== "string" || a.name.length === 0) {
              err(`${at}.name must be a non-empty string`);
            } else if (seenNames.has(a.name)) {
              err(`${at}.name "${a.name}" is declared more than once`);
            } else {
              seenNames.add(a.name);
            }
            if (typeof a.path !== "string" || !WASM_PATH_OK.test(a.path)) {
              err(
                `${at}.path "${a.path}" must be a bundle-relative *.wasm ` +
                  `path (no leading "/", no ".." segment)`,
              );
            } else {
              const resolved = resolve(manifestDir, a.path);
              if (existsSync(resolved)) {
                const size = statSync(resolved).size;
                const hostCeiling =
                  a.purpose === "engine"
                    ? WASM_MAX_ENGINE_ARTIFACT_BYTES
                    : WASM_MAX_ARTIFACT_BYTES;
                const ceiling =
                  typeof a.maxBytes === "number" && a.maxBytes > 0
                    ? Math.min(a.maxBytes, hostCeiling)
                    : hostCeiling;
                if (size > ceiling) {
                  err(
                    `${at} file "${a.path}" is ${size} bytes, over its ` +
                      `${ceiling}-byte ceiling`,
                  );
                }
                declaredTotal += size;
                if (
                  typeof a.integrity === "string" &&
                  SRI_OK.test(a.integrity)
                ) {
                  const alg = a.integrity.split("-", 1)[0];
                  const actual = sri(alg, readFileSync(resolved));
                  if (actual !== a.integrity) {
                    err(
                      `${at}.integrity does not match "${a.path}" (the file is ` +
                        `${actual}) — re-stamp with \`paged-plugin integrity\``,
                    );
                  }
                }
              } else {
                // File not present at validate time (the bundle may not
                // be built yet); count the declared budget toward the
                // total so an over-budget DECLARATION is still caught.
                declaredTotal +=
                  typeof a.maxBytes === "number" ? a.maxBytes : 0;
              }
            }
            if (
              a.integrity !== undefined &&
              (typeof a.integrity !== "string" || !SRI_OK.test(a.integrity))
            ) {
              err(
                `${at}.integrity must be a Subresource Integrity token ` +
                  `("sha384-<base64>"; sha256/sha512 accepted)`,
              );
            }
            if (a.purpose === undefined || !WASM_PURPOSES.has(a.purpose)) {
              err(`${at}.purpose must be layout|codec|compute|engine`);
            }
            if (a.maxBytes !== undefined) {
              if (!Number.isInteger(a.maxBytes) || a.maxBytes < 1) {
                err(`${at}.maxBytes must be a positive integer`);
              } else {
                const cap =
                  a.purpose === "engine"
                    ? WASM_MAX_ENGINE_ARTIFACT_BYTES
                    : WASM_MAX_ARTIFACT_BYTES;
                if (a.maxBytes > cap) {
                  err(
                    `${at}.maxBytes (${a.maxBytes}) exceeds the host ` +
                      `per-artifact ceiling (${cap})`,
                  );
                }
              }
            }
          }
          if (declaredTotal > WASM_MAX_TOTAL_BYTES) {
            err(
              `"capabilities.wasm" total (${declaredTotal} bytes) exceeds ` +
                `the bundle ceiling (${WASM_MAX_TOTAL_BYTES})`,
            );
          }
        }
      }
    }
  }

  // Contributions + namespace rule.
  const contributes = manifest.contributes;
  if (contributes !== undefined) {
    if (typeof contributes !== "object" || contributes === null) {
      err(`"contributes" must be an object`);
    } else {
      for (const key of Object.keys(contributes)) {
        if (
          ![
            "tools",
            "panels",
            "commands",
            "editContexts",
            "objectTypes",
            "importers",
            "documentKinds",
            "exporters",
            "presentations",
            "views",
            "partTypes",
            "documentKinds",
            "objectModel",
          ].includes(key)
        ) {
          err(`unknown contribution kind "${key}"`);
        }
      }
      const ns = typeof manifest.id === "string" ? `${manifest.id}.` : null;
      for (const kind of [
        "tools",
        "commands",
        "importers",
        "documentKinds",
        "exporters",
        "presentations",
        "views",
        "documentKinds",
      ]) {
        const ids = contributes[kind];
        if (ids === undefined) continue;
        if (!isStringArray(ids)) {
          err(`"contributes.${kind}" must be a string array`);
          continue;
        }
        if (ns) {
          for (const id of ids) {
            if (!id.startsWith(ns)) {
              err(
                `contributed ${kind.slice(0, -1)} "${id}" must be namespaced under "${ns}"`,
              );
            }
          }
        }
      }
      const panels = contributes.panels;
      if (panels !== undefined) {
        if (!isStringArray(panels)) {
          err(`"contributes.panels" must be a string array`);
        } else {
          const ns2 =
            typeof manifest.id === "string" ? `${manifest.id}.` : null;
          for (const p of panels) {
            if (p.endsWith(".panel.json")) {
              const path = resolve(manifestDir, p);
              if (!existsSync(path))
                err(`panel file not found: ${p} (resolved ${path})`);
            } else if (ns2 && !p.startsWith(ns2)) {
              err(
                `contributed panel "${p}" must be namespaced under "${ns2}" (or be a *.panel.json path)`,
              );
            }
          }
        }
      }
      const ecs = contributes.editContexts;
      if (ecs !== undefined) {
        if (!Array.isArray(ecs)) {
          err(`"contributes.editContexts" must be an array`);
        } else {
          for (const ec of ecs) {
            if (
              typeof ec !== "object" ||
              ec === null ||
              typeof ec.type !== "string" ||
              !ENTRIES.has(ec.entry) ||
              (ec.priority !== undefined && !Number.isInteger(ec.priority))
            ) {
              err(
                `each editContext needs { type: string, entry: "doubleClick" }`,
              );
            }
          }
        }
      }
      const ots = contributes.objectTypes;
      if (ots !== undefined) {
        if (!Array.isArray(ots)) {
          err(`"contributes.objectTypes" must be an array`);
        } else {
          for (const ot of ots) {
            if (
              typeof ot !== "object" ||
              ot === null ||
              typeof ot.type !== "string" ||
              !BAKED_FALLBACKS.has(ot.bakedFallback)
            ) {
              err(
                `each objectType needs { type: string, bakedFallback: group|rectangle|raster }`,
              );
            }
          }
        }
      }
      // `.paged` container part-types (file-format.md §8.1) — declarative.
      const pts = contributes.partTypes;
      if (pts !== undefined) {
        if (!Array.isArray(pts)) {
          err(`"contributes.partTypes" must be an array`);
        } else {
          for (const pt of pts) {
            if (
              typeof pt !== "object" ||
              pt === null ||
              typeof pt.type !== "string" ||
              !["spec", "source", "derived"].includes(pt.role) ||
              typeof pt.format !== "string" ||
              (pt.linkable !== undefined && typeof pt.linkable !== "boolean")
            ) {
              err(
                `each partType needs { type: string, role: spec|source|derived, format: string, linkable?: boolean }`,
              );
            }
          }
        }
      }
    }
  }

  validateObjectModel(manifest, manifestDir, err);
  return errors;
}

// ── main ─────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const command = argv[0];

function readManifest(target) {
  const manifestPath = resolve(process.cwd(), target);
  if (!existsSync(manifestPath)) fail(`no such file: ${manifestPath}`);
  try {
    return {
      manifestPath,
      manifest: JSON.parse(readFileSync(manifestPath, "utf8")),
    };
  } catch (e) {
    fail(`invalid JSON in ${manifestPath}: ${e.message}`);
  }
}

/** `<bundle-dir>` or a manifest path → the manifest path. */
function manifestPathOf(target) {
  const p = resolve(process.cwd(), target);
  if (existsSync(p) && statSync(p).isDirectory())
    return join(p, "manifest.json");
  return p;
}

/** The declared wasm artifacts of a manifest, each with its file path. */
function wasmArtifacts(manifest, manifestDir) {
  const list = manifest?.capabilities?.wasm;
  if (!Array.isArray(list)) return [];
  return list
    .filter((a) => a && typeof a.path === "string" && WASM_PATH_OK.test(a.path))
    .map((a) => ({ artifact: a, file: resolve(manifestDir, a.path) }));
}

// ── init ─────────────────────────────────────────────────────────

/** The files `init` writes, for a plugin `id` named `name`, against this
 *  package at `sdkVersion`. */
function scaffold({ id, name, packageName, sdkVersion }) {
  const command = `${id}.command.hello`;
  const manifest = {
    id,
    name,
    version: "0.1.0",
    apiVersion: "^0.2",
    capabilities: { document: { read: "broad" } },
    contributes: {
      commands: [command],
      // The command's typed twin (ADR 323): scripts, the CLI and other
      // plugins invoke it through host.objects.
      objectModel: {
        kinds: [],
        commands: [
          {
            id: command,
            title: "Say hello",
            args: { kind: "struct", fields: {} },
          },
        ],
      },
    },
  };
  return {
    "package.json": `${JSON.stringify(
      {
        name: packageName,
        private: true,
        version: "0.1.0",
        type: "module",
        scripts: {
          typecheck: "tsc",
          test: "node --test test/activate.test.ts",
          validate: "paged-plugin validate src/manifest.json",
        },
        peerDependencies: { "@paged-media/plugin-sdk": `>=${sdkVersion}` },
        devDependencies: {
          "@paged-media/plugin-sdk": `^${sdkVersion}`,
          "@types/node": "^24.0.0",
          // The contract's types name React's (a panel's component); React
          // itself is needed only by a plugin that renders with it.
          "@types/react": "^19.3.0",
          typescript: "^7.0.2",
        },
      },
      null,
      2,
    )}\n`,
    "tsconfig.json": `${JSON.stringify(
      {
        compilerOptions: {
          target: "es2022",
          module: "nodenext",
          moduleResolution: "nodenext",
          lib: ["es2022", "dom"],
          types: ["node"],
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
          resolveJsonModule: true,
          verbatimModuleSyntax: true,
        },
        include: ["src", "test"],
      },
      null,
      2,
    )}\n`,
    "src/manifest.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "src/index.ts": `// ${name}: the bundle. Types come from @paged-media/plugin-sdk/api (type-only:
// nothing there exists at run time), values from @paged-media/plugin-sdk and
// from the host your activate() receives.

import type { PluginManifest } from "@paged-media/plugin-sdk/api";
import { defineBundle } from "@paged-media/plugin-sdk";

import manifest from "./manifest.json" with { type: "json" };

const HELLO = "${command}";

export const bundle = defineBundle({
  manifest: manifest as PluginManifest,
  activate(host) {
    const hello = async (): Promise<string> => {
      const meta = await host.document.meta();
      return \`hello from ${id}: \${meta.pageCount} pages\`;
    };
    // The typed command, for scripts, the CLI and other plugins ...
    host.contribute.objectModel({
      kinds: [],
      commands: [
        {
          id: HELLO,
          title: "Say hello",
          args: { kind: "struct", fields: {} },
          handler: hello,
        },
      ],
    });
    // ... and the same command in the editor's command palette.
    host.contribute.command({
      id: HELLO,
      title: "Say hello",
      handler: async () => host.log.info(await hello()),
    });
    // The host takes down everything registered through it; dispose only
    // what you allocate outside it (timers, caches).
    return { dispose() {} };
  },
});
`,
    "test/activate.test.ts": `// Activate the bundle against the SDK's fake editor, then dispose it: the
// editor must be left exactly as it was found.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createFakeEditor,
  loadBundle,
  mapBacking,
  silentConsole,
} from "@paged-media/plugin-sdk";

import { bundle } from "../src/index.ts";

test("activates with one namespaced command, and dispose removes it", () => {
  const fake = createFakeEditor();
  const loaded = loadBundle(() => fake.editor, bundle, {
    console: silentConsole,
    storage: mapBacking(),
  });
  assert.deepEqual(fake.ids("commands"), ["${command}"]);
  loaded.dispose();
  assert.deepEqual(fake.ids("commands"), []);
});
`,
    ".gitignore": "node_modules/\ndist/\n",
    "README.md": `# ${name}

A paged extension, written by \`paged-plugin init\`.

\`\`\`sh
npm install
npm test               # activate and dispose against the SDK's fake editor (Node 24)
npm run typecheck
npm run validate       # paged-plugin validate src/manifest.json
\`\`\`

\`src/manifest.json\` names the plugin (\`${id}\` namespaces every id it
registers) and what it may do; \`src/index.ts\` is its \`activate(host)\`. Types
come from \`@paged-media/plugin-sdk/api\`, values from \`@paged-media/plugin-sdk\`
and from the host. \`@paged-media/plugin-sdk\` is a peer dependency: the editor
provides the one copy at run time.
`,
  };
}

if (command === "init") {
  let dirArg;
  let id;
  let name;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--id" || a === "--name") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) usage();
      if (a === "--id") id = v;
      else name = v;
    } else if (a.startsWith("--") || dirArg !== undefined) usage();
    else dirArg = a;
  }
  const dir = resolve(process.cwd(), dirArg ?? ".");
  if (existsSync(dir) && !statSync(dir).isDirectory())
    fail(`${dir} is not a directory`);
  const base = (dirArg ? dir.split(sep).pop() : "hello") || "hello";
  const slug =
    base
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "") || "hello";
  id ??= `com.example.${slug}`;
  name ??= slug.replace(
    /(^|-)([a-z])/g,
    (_m, sp, c) => `${sp ? " " : ""}${c.toUpperCase()}`,
  );
  if (!ID_PATTERN.test(id))
    fail(
      `--id "${id}" is not a reverse-DNS plugin id (e.g. com.example.hello)`,
    );
  const sdkVersion = JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
      "utf8",
    ),
  ).version;
  const files = scaffold({ id, name, packageName: slug, sdkVersion });
  const taken = Object.keys(files).filter((f) => existsSync(join(dir, f)));
  if (taken.length > 0)
    fail(
      `${dir} already has ${taken.join(", ")}; init writes into a new or empty directory`,
    );
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  console.log(`✓ ${id} in ${dir}`);
  for (const file of Object.keys(files)) console.log(`  ${file}`);
  console.log(
    `next: ${dirArg ? `cd ${dirArg} && ` : ""}npm install && npm test`,
  );
  process.exit(0);
}

if (command === "integrity") {
  // Stamp `integrity` (sha384) into every declared wasm artifact — at build
  // time, before the bundle is packed — or verify the stamps with --check.
  const check = argv.includes("--check");
  const target = argv.slice(1).find((a) => !a.startsWith("--"));
  if (!target) usage();
  const manifestPath = manifestPathOf(target);
  const { manifest } = readManifest(manifestPath);
  const raw = readFileSync(manifestPath, "utf8");
  const items = wasmArtifacts(manifest, dirname(manifestPath));
  const problems = [];
  let changed = 0;
  for (const { artifact, file } of items) {
    if (!existsSync(file)) {
      problems.push(
        `${artifact.name}: "${artifact.path}" is not built — nothing to stamp`,
      );
      continue;
    }
    const alg =
      typeof artifact.integrity === "string" && SRI_OK.test(artifact.integrity)
        ? artifact.integrity.split("-", 1)[0]
        : "sha384";
    const actual = sri(check ? alg : "sha384", readFileSync(file));
    if (artifact.integrity === actual) continue;
    if (check) {
      problems.push(
        `${artifact.name}: ${artifact.integrity ? `stamp ${artifact.integrity} is stale` : "no stamp"} (the file is ${actual})`,
      );
    } else {
      artifact.integrity = actual;
      changed++;
    }
  }
  if (problems.length > 0) {
    console.error(`✗ ${manifestPath}`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  if (check) {
    console.log(
      `✓ ${manifest.id}: ${items.length} wasm artifact(s), integrity matches`,
    );
    process.exit(0);
  }
  if (changed > 0) {
    const indent = /^\{\n(\s+)"/.exec(raw)?.[1] ?? "  ";
    writeFileSync(
      manifestPath,
      JSON.stringify(manifest, null, indent) + (raw.endsWith("\n") ? "\n" : ""),
    );
  }
  console.log(
    `✓ ${manifest.id}: stamped ${changed} of ${items.length} wasm artifact(s)`,
  );
  process.exit(0);
}

if (command === "modules-upload") {
  // Put a package's declared wasm on the module host (ADR 326), so a host can
  // resolve it as `<host>/<package>/<version>/<path in package>`: brotli
  // (`Content-Encoding: br`), `application/wasm`, immutable for a year.
  // Idempotent (HEAD first): artifacts that are already hosted need no
  // token and exit 0. An artifact that is NOT hosted and cannot be uploaded
  // because CLOUDFLARE_API_TOKEN is missing is a failure (exit 1): a publish
  // step that uploaded nothing must not look like one that did. `--dry-run`
  // lists what would be uploaded and exits 0.
  const dry = argv.includes("--dry-run");
  const target = argv.slice(1).find((a) => !a.startsWith("--"));
  if (!target) usage();
  const host = (
    process.env.PAGED_MODULE_HOST ?? "https://modules.paged.media"
  ).replace(/\/+$/, "");
  const bucket = process.env.PAGED_MODULE_BUCKET ?? "paged-modules";
  const manifestPath = manifestPathOf(target);
  const { manifest } = readManifest(manifestPath);
  // The package the bundle ships in: the nearest package.json at or above
  // the manifest. Its name + version name the immutable home.
  let pkgRoot = dirname(manifestPath);
  while (!existsSync(join(pkgRoot, "package.json"))) {
    const up = dirname(pkgRoot);
    if (up === pkgRoot) fail(`no package.json at or above ${manifestPath}`);
    pkgRoot = up;
  }
  const pkg = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8"));
  if (typeof pkg.name !== "string" || typeof pkg.version !== "string") {
    fail(`${join(pkgRoot, "package.json")} needs a name and a version`);
  }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const items = wasmArtifacts(manifest, dirname(manifestPath));
  let missing = 0;
  let failed = false;
  for (const { artifact, file } of items) {
    if (!existsSync(file)) {
      console.error(
        `::error::${artifact.name}: "${artifact.path}" is not built`,
      );
      failed = true;
      continue;
    }
    const inPkg = relative(pkgRoot, file).split(sep).join("/");
    const key = `${pkg.name}/${pkg.version}/${inPkg}`;
    const url = `${host}/${key}`;
    let present = false;
    try {
      present = (await fetch(url, { method: "HEAD" })).ok;
    } catch {
      present = false;
    }
    if (present) {
      console.log(`${url} · already hosted`);
      continue;
    }
    if (dry) {
      console.log(`${url} · would upload`);
      missing++;
      continue;
    }
    if (!token) {
      console.log(
        `${url} · not hosted (skipped: CLOUDFLARE_API_TOKEN is not set)`,
      );
      missing++;
      continue;
    }
    const bytes = readFileSync(file);
    const br = brotliCompressSync(bytes, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 10,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
      },
    });
    const dir = mkdtempSync(join(tmpdir(), "paged-modules-"));
    const tmp = join(dir, "module.wasm.br");
    writeFileSync(tmp, br);
    try {
      execFileSync(
        "npx",
        [
          "-y",
          "wrangler@4",
          "r2",
          "object",
          "put",
          `${bucket}/${key}`,
          // Wrangler 4 runs `r2 object` commands against the local
          // simulator unless told otherwise.
          "--remote",
          "--file",
          tmp,
          "--content-type",
          "application/wasm",
          "--content-encoding",
          "br",
          "--cache-control",
          "public, max-age=31536000, immutable",
        ],
        { stdio: ["ignore", "inherit", "inherit"] },
      );
    } catch (e) {
      console.error(
        `::error::${artifact.name}: upload to ${bucket}/${key} failed: ${e.message}`,
      );
      failed = true;
      continue;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log(
      `${url} · uploaded (${(bytes.length / 1048576).toFixed(1)} MiB, ` +
        `${(br.length / 1048576).toFixed(1)} MiB brotli, ${sri("sha384", bytes)})`,
    );
  }
  if (failed) process.exit(1);
  console.log(
    `modules: ${items.length} declared` +
      (missing > 0
        ? `, ${missing} not hosted${dry ? "" : " (no token)"}`
        : ", all hosted"),
  );
  if (missing > 0 && !dry) {
    console.error(
      `::error::${missing} of ${items.length} wasm artifact(s) are not hosted and nothing was uploaded: ` +
        `CLOUDFLARE_API_TOKEN is not set. Set it (with CLOUDFLARE_ACCOUNT_ID) and run again, ` +
        `or pass --dry-run to list what an upload would do.`,
    );
    process.exit(1);
  }
  process.exit(0);
}

if (command === "untyped") {
  // Print a baseline for the given manifests (the generator).
  const targets = argv.slice(1);
  if (targets.length === 0) usage();
  const plugins = {};
  for (const t of targets) {
    const { manifest } = readManifest(t);
    const list = untypedCommands(manifest);
    if (list.length > 0) plugins[manifest.id] = list;
  }
  const sorted = Object.fromEntries(
    Object.entries(plugins).sort(([a], [b]) => a.localeCompare(b)),
  );
  console.log(JSON.stringify({ adr: "323", plugins: sorted }, null, 2));
  process.exit(0);
}

let baselinePath = DEFAULT_BASELINE;
const rest = [];
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === "--untyped-baseline")
    baselinePath = resolve(process.cwd(), argv[++i] ?? "");
  else rest.push(argv[i]);
}
const target = rest[0];
if (command !== "validate" || !target) usage();

const { manifestPath, manifest } = readManifest(target);
const errors = validateManifest(manifest, dirname(manifestPath));
const warnings = [];
checkUntyped(
  manifest,
  loadBaseline(baselinePath),
  (m) => errors.push(m),
  (m) => warnings.push(m),
);
for (const w of warnings) console.error(`warning: ${w}`);
if (errors.length > 0) {
  console.error(`✗ ${manifestPath}`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `✓ ${manifest.id}@${manifest.version} valid (apiVersion ${manifest.apiVersion})`,
);
