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

// The CLI is a HOST (ADR 324 §1): the third injector of `host.objects`,
// after the editor and the harness. It reuses `createHeadlessHost` — the
// engine wasm booted in Node, the shared object / data-provider
// registries — and adds what a command line needs: open a file, discover and
// activate the installed bundles, save or export the result.

import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { BundleHost, PagedBundle } from "@paged-media/plugin-api";
import {
  API_VERSION,
  createHeadlessHost,
  protocolFromVersion,
  resolveCanvasWasm,
  type HeadlessHost,
  mlObjectModel,
} from "@paged-media/plugin-sdk";

import {
  aiObjectModel,
  complete,
  createDirectTransport,
  type AiTransport,
} from "@paged-media/ai";
import ENGINE_CATALOG from "@paged-media/ai/catalog";

import {
  AUTO_PLUGINS,
  autoCandidates,
  importBundle,
  resolvable,
  type DiscoveredBundle,
  type DiscoveryProblem,
} from "./plugins";
import { cliMlBackend, mlHostUrl, nodePngCodec } from "./ml";
import { installNodeShims } from "./node-shims";
import { withModuleContentDrawn } from "./module-content";
import { facesOf, fontOptions } from "./fonts";
import {
  type Captured,
  captureNative,
  must,
  nativeOnly,
  runOver,
  standIn,
} from "./native";
import { BIN, CliError, EXIT } from "./errors";

/** `import`: a file a loaded module's importer opens (.docx, .pptx, .pdf,
 *  .xlsx, .html, …), onto a new blank document. */
export type DocFormat = "paged" | "idml" | "import";

/** A format the native `paged` writes: `pdf`, `idml` or `paged`, with or
 *  without its dot. */
export const isNativeFormat = (format: string): boolean =>
  /^\.?(pdf|idml|paged)$/i.test(format);

export interface SessionOptions {
  cwd?: string;
  /** Read the document from this file, a later state of the one named. */
  from?: string;
  /** The bundles to load: an explicit list, or `"auto"` for discovery from
   *  the cwd. Absent (and `[]`): none — a bundle loads only when asked for. */
  plugins?: readonly string[] | "auto";
  /** A TTF/OTF every load lays text out with (the editor's default font).
   *  Absent: the face the CLI ships (Inter, see `bundledFont`). */
  font?: string;
  /** No fallback face at all: text no font answers for is not set. */
  noDefaultFont?: boolean;
  /** The options of `paged export` a .pdf or .idml is written with (fonts,
   *  links, colour profile, PDF options), unread: they are the native
   *  program's. */
  native?: readonly string[];
  /** Where the session says what the caller should know (stderr). */
  say?: (text: string) => void;
  /** Where to resolve the engine from (else this package). */
  engineFrom?: string;
  /** The local image model's host (`--ml-host`; else PAGED_ML_HOST_URL,
   *  else the default loopback address). */
  mlHost?: string;
  log?: {
    debug(...a: unknown[]): void;
    info(...a: unknown[]): void;
    warn(...a: unknown[]): void;
    error(...a: unknown[]): void;
  };
}

export interface LoadedPlugin {
  id: string;
  source: string;
  version: string | null;
  host: BundleHost;
  module: Record<string, unknown>;
}

export interface CliSession {
  readonly h: HeadlessHost;
  readonly docPath: string | null;
  readonly docFormat: DocFormat | null;
  readonly engineVersion: string;
  readonly protocol: number;
  readonly plugins: readonly LoadedPlugin[];
  /** The CLI's own driver host (broad document capabilities): what `run`
   *  scripts and the verbs use for undo / reads outside `objects`. */
  readonly driver: BundleHost;
  readonly pluginProblems: readonly DiscoveryProblem[];
  plugin(id: string): LoadedPlugin | undefined;
  /** The document as a `.paged` file's bytes, the plug-ins' pending state
   *  settled first, as File ▸ Save does. */
  paged(): Promise<Uint8Array>;
  /** Write the document to `out` in `format` (default: its extension).
   *  `.paged` is this session's own; the native `paged` writes `.pdf` and
   *  `.idml` from it; any other format is a plug-in exporter's, by its id or
   *  extension. */
  write(out: string, format?: string): Promise<Written>;
  /** The document has changes no file holds yet. */
  readonly unsaved: boolean;
  /** A line for stderr, as it is. */
  readonly say: (text: string) => void;
  /** A line for stderr, in this program's name. */
  readonly note: (text: string) => void;
  dispose(): void;
}

export interface Written {
  path: string;
  format: string;
  bytes: number;
}

const silent = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * The oldest engine protocol the CLI runs on. The object model's core seam
 * is protocol-aware (DESIGN.md §21.9): at >= 71 core addresses go straight
 * to `Set` / `RequestGet` / `RequestQuery` and core objects can be created
 * and deleted; at 70 the interim table serves (no core creates). The
 * vendored wire may be newer than the installed engine, so the CLI pins the
 * handshake to the engine it FOUND (not the vendored stamp), within range.
 */
export const MIN_ENGINE_PROTOCOL = 70;

/** The protocol of the canvas-wasm `resolveFrom` resolves (no boot). */
export async function engineProtocolOnDisk(
  resolveFrom: string,
): Promise<{ version: string; protocol: number }> {
  const { version } = await resolveCanvasWasm(resolveFrom);
  const protocol = protocolFromVersion(version);
  if (protocol === null)
    throw new CliError(
      EXIT.usage,
      `the engine ${version}: not a 0.<protocol>.<patch> version`,
    );
  if (protocol < MIN_ENGINE_PROTOCOL) {
    throw new CliError(
      EXIT.usage,
      `the engine ${version} speaks protocol ${protocol}; the CLI needs >= ${MIN_ENGINE_PROTOCOL}`,
    );
  }
  return { version, protocol };
}

/** The packages this program ships in: the workspace's `@paged-media/cli`,
 *  and `@paged-media/paged`, the engine package on npm whose `paged-node` bin
 *  is this CLI, bundled (PM-0008, amendment 3; PM-0021). */
export const CLI_PACKAGES: readonly string[] = [
  "@paged-media/cli",
  "@paged-media/paged",
];

/** The packages the engine is found in: `@paged-media/paged` (which, when
 *  the CLI runs from it, is the CLI's own package), else the workspace's
 *  `@paged-media/canvas-wasm`. */
export const ENGINE_PACKAGES: readonly string[] = [
  "@paged-media/paged",
  "@paged-media/canvas-wasm",
];

/** The directory of this package (the anchor the engine resolves from). */
export function packageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pj = join(dir, "package.json");
    if (existsSync(pj)) {
      try {
        const name = (JSON.parse(readFileSync(pj, "utf8")) as { name?: string })
          .name;
        if (name !== undefined && CLI_PACKAGES.includes(name)) return dir;
      } catch {
        /* keep walking */
      }
    }
    dir = dirname(dir);
  }
  return dirname(fileURLToPath(import.meta.url));
}

export function cliVersion(): string {
  try {
    return (
      JSON.parse(readFileSync(join(packageRoot(), "package.json"), "utf8")) as {
        version: string;
      }
    ).version;
  } catch {
    return "0.0.0";
  }
}

export function docFormatOf(path: string): DocFormat {
  const ext = extname(path).toLowerCase();
  if (ext === ".paged") return "paged";
  if (ext === ".idml") return "idml";
  if (ext) return "import";
  throw new CliError(EXIT.usage, `${path}: not a .paged or .idml document`);
}

/** The face the CLI ships, as the Rust CLI does: Inter (SIL Open Font
 *  License 1.1). The npm package carries it as fonts/Inter.ttf; in a
 *  checkout it is the engine's own copy (engine/core/corpus/fonts). */
export const BUNDLED_FONT = "Inter.ttf";

/** The path of the bundled face, looked for beside `roots` (the CLI's
 *  package and the engine's): `<root>/fonts/Inter.ttf`, else a checkout's
 *  `engine/core/corpus/fonts/Inter.ttf` above it. Null: not found. */
export function bundledFont(roots: readonly string[]): string | null {
  for (const root of roots) {
    const shipped = join(root, "fonts", BUNDLED_FONT);
    if (existsSync(shipped)) return shipped;
    let dir = root;
    for (let i = 0; i < 6; i++) {
      const inRepo = join(dir, "engine/core/corpus/fonts", BUNDLED_FONT);
      if (existsSync(inRepo)) return inRepo;
      dir = dirname(dir);
    }
  }
  return null;
}

function readInput(path: string): Uint8Array {
  try {
    return readFileSync(path);
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `cannot read ${path}: ${(err as Error).message}`,
    );
  }
}

/** Best effort: make a directory entry durable (not every platform lets a
 *  directory be opened or synced). */
function syncDirectory(dir: string): void {
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* the file's own bytes are synced; the entry follows with the next flush */
  }
}

/**
 * Write `bytes` to `path` so that a reader, or a crash, sees the old file or
 * the new one and never a part of either: the bytes go to a new file beside
 * the target, are synced, and that file is renamed over the target. Saving a
 * document back to its source goes through here, so a failed save leaves the
 * source as it was. An existing target keeps its permissions, and a target
 * that is a symbolic link keeps being one (the file it names is replaced).
 */
export function writeFileAtomic(path: string, bytes: Uint8Array): void {
  let target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  let kept: number | null = null;
  if (existsSync(target)) {
    target = realpathSync(target);
    kept = statSync(target).mode & 0o777;
  }
  const dir = dirname(target);
  const temp = join(
    dir,
    `.${basename(target)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  // "wx": the temporary name must not exist, so nothing is written through
  // a file or link someone else put there.
  const fd = openSync(temp, "wx", kept ?? 0o666);
  try {
    try {
      if (kept !== null) fchmodSync(fd, kept);
      let at = 0;
      while (at < bytes.byteLength)
        at += writeSync(fd, bytes, at, bytes.byteLength - at);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, target);
  } catch (err) {
    try {
      unlinkSync(temp);
    } catch {
      /* already gone */
    }
    throw err;
  }
  syncDirectory(dir);
}

export function writeOutput(path: string, bytes: Uint8Array): void {
  try {
    writeFileAtomic(path, bytes);
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `cannot write ${path}: ${(err as Error).message}`,
    );
  }
}

/**
 * Boot the engine, open `docPath` (or nothing), discover and activate the
 * bundles. Every bundle gets its own host bound to its manifest; they meet
 * through the shared registries.
 */
export async function openSession(
  docPath: string | null,
  options: SessionOptions = {},
): Promise<CliSession> {
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? silent;
  const say = options.say ?? (() => {});
  const note = (text: string) => say(`${BIN}: ${text}`);
  const native = options.native ?? [];
  const format = docPath ? docFormatOf(docPath) : null;
  const docBytes = docPath
    ? readInput(options.from ?? resolve(cwd, docPath))
    : null;
  installNodeShims();
  const resolveFrom =
    options.engineFrom ?? process.env["PAGED_ENGINE_FROM"] ?? packageRoot();
  // Without a face the engine sets no text at all and a PDF's pages come out
  // blank, so a run without --font takes the bundled one, as the Rust CLI
  // does; only --no-default-font goes without, and that is said out loud.
  let font: Uint8Array | undefined;
  if (options.font) font = readInput(resolve(cwd, options.font));
  else if (options.noDefaultFont)
    note(
      "warning: --no-default-font: text no registered font answers for is not set (exported pages may be blank)",
    );
  else {
    const path = bundledFont([packageRoot(), resolve(cwd, resolveFrom)]);
    if (path) font = readInput(path);
    else
      note(
        `warning: the bundled ${BUNDLED_FONT} is missing, so text is not set and exported pages may be blank — pass --font <file.ttf>`,
      );
  }
  // Extensions ADR 1100 — the ML doors answer from the local image model
  // host; scripts and `invoke` reach it as paged.ml.generate / .edit.
  const ml = cliMlBackend(mlHostUrl(options.mlHost));
  let h: HeadlessHost;
  try {
    const { protocol } = await engineProtocolOnDisk(resolveFrom);
    h = await createHeadlessHost({
      console: log,
      resolveFrom,
      expectedProtocol: protocol,
      ml: ml.backend,
      ...(font ? { defaultFont: font, engineShaper: true } : {}),
    });
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(
      EXIT.usage,
      `cannot boot the engine: ${(err as Error).message}`,
    );
  }
  const fail = (err: unknown): never => {
    h.dispose();
    throw err;
  };

  // Scripts may ask Claude (`await paged.invoke("paged.ai.complete", …)`),
  // answered with the caller's own credential. The client is built on the
  // first call, so a run that never asks needs no key.
  h.objects.register({ plugin: "paged.ai", model: aiObjectModel(cliComplete) });
  h.objects.register({
    plugin: "paged.ml",
    model: mlObjectModel(ml.backend, nodePngCodec),
  });

  if (docBytes && format !== "import") {
    try {
      await h.load(docBytes);
    } catch (err) {
      fail(new CliError(EXIT.usage, `${docPath}: ${(err as Error).message}`));
    }
  }

  // ---- the CLI's own driver bundle: loaded first, so the doors it uses
  // (undo, reads) are its own, independent of which plugins load.
  let driver: BundleHost | null = null;
  h.loadBundle({
    manifest: {
      id: "media.paged.cli",
      name: "paged CLI",
      version: cliVersion(),
      apiVersion: `^${API_VERSION.split(".").slice(0, 2).join(".")}`,
      capabilities: {
        document: { read: "broad", write: "broad" },
        rendering: ["hitTest"],
        documents: { export: true, open: true },
      },
    },
    activate(host) {
      driver = host;
      return { dispose() {} };
    },
  });

  // The document's own faces (src/fonts.ts), asked for when the fallback face
  // does not serve its text, or when an option says where faces are.
  const ownPath = docPath ? resolve(cwd, docPath) : null;
  const serveFonts = async (ask: (options: string[]) => Promise<Captured>) => {
    const options = ["--json", ...fontOptions(native)];
    const rows = await driver!.document.collection<{ isMissing: boolean }>(
      "fonts",
    );
    if (options.length === 1 && !rows.some((r) => r.isMissing)) return;
    try {
      h.registerFonts(facesOf(await ask(options), say));
    } catch (err) {
      note(
        `text is measured in the fallback face, not in the document's fonts: ${(err as Error).message}`,
      );
    }
  };
  if (ownPath && format !== "import") {
    const file = options.from ? standIn(options.from, ownPath) : [ownPath];
    await serveFonts((asked) =>
      captureNative(["fonts", ...file, ...asked], cwd),
    );
  }

  // ---- bundles
  const plugins: LoadedPlugin[] = [];
  const problems: DiscoveryProblem[] = [];
  const explicit = options.plugins !== AUTO_PLUGINS;
  const sources =
    options.plugins === AUTO_PLUGINS
      ? autoCandidates(cwd).filter((s) => resolvable(s, cwd))
      : [...(options.plugins ?? [])];
  for (const source of sources) {
    let found: DiscoveredBundle;
    try {
      found = await importBundle(source, cwd);
    } catch (err) {
      if (explicit)
        fail(
          new CliError(
            EXIT.usage,
            `plugin ${source}: ${(err as Error).message}`,
          ),
        );
      problems.push({ source, error: (err as Error).message });
      continue;
    }
    if (plugins.some((p) => p.id === found.bundle.manifest.id)) continue;
    let captured: BundleHost | null = null;
    const wrapped: PagedBundle = {
      manifest: found.bundle.manifest,
      activate(host) {
        captured = host;
        return found.bundle.activate(host);
      },
    };
    try {
      h.loadBundle(wrapped);
    } catch (err) {
      const why = `activation failed: ${(err as Error).message}`;
      if (explicit)
        fail(
          new CliError(
            EXIT.usage,
            `plugin ${source} (${found.bundle.manifest.id}): ${why}`,
          ),
        );
      problems.push({ source, error: why });
      continue;
    }
    plugins.push({
      id: found.bundle.manifest.id,
      source,
      version: found.version,
      host: captured!,
      module: found.module,
    });
  }

  // A file a module imports: its importer opens it onto a new blank
  // document, as the editor's File ▸ Open does with nothing open.
  if (docBytes && format === "import") {
    const ext = extname(docPath!).toLowerCase();
    const importer = h
      .importersContributed()
      .find((i) => i.extensions.includes(ext));
    if (!importer)
      fail(
        new CliError(
          EXIT.usage,
          `${docPath}: not a .paged or .idml document, and no loaded module imports ${ext}`,
        ),
      );
    try {
      await h.newBlank(612, 792);
      await importer!.import({
        name: basename(docPath!),
        bytes: docBytes,
        mimeType: "",
        newDocument: true,
      });
      const { bytes } = await h.exportDocument("paged");
      await serveFonts((asked) => runOver(bytes, ownPath, cwd, "fonts", asked));
    } catch (err) {
      fail(
        new CliError(
          EXIT.usage,
          `${docPath}: ${importer!.title} import failed: ${(err as Error).message}`,
        ),
      );
    }
  }

  let unsaved = false;
  driver!.document.onDidChange(() => (unsaved = true));
  const session: CliSession = {
    h,
    docPath: ownPath,
    docFormat: format,
    engineVersion: h.engineVersion,
    protocol: h.protocolVersion,
    plugins,
    driver: driver!,
    pluginProblems: problems,
    plugin: (id) => plugins.find((p) => p.id === id),
    say,
    note,
    get unsaved() {
      return unsaved;
    },
    async paged() {
      await h.willSave.fire();
      return (await h.exportDocument("paged")).bytes;
    },
    async write(out, given) {
      const path = resolve(cwd, out);
      const fmt = given ?? extname(path);
      const format = fmt.replace(/^\./, "").toLowerCase();
      const wrote = (): Written => {
        unsaved = false;
        return { path, format, bytes: statSync(path).size };
      };
      if (isNativeFormat(format)) {
        const write = async () => {
          const bytes = await session.paged();
          // The `.paged` is written here as it is, unless an option asks the
          // native program for something (or for its refusal).
          if (format === "paged" && !nativeOnly({ native }))
            return writeOutput(path, bytes);
          mkdirSync(dirname(path), { recursive: true });
          must(
            await runOver(bytes, session.docPath, cwd, "export", [
              ...native,
              `--format=${format}`,
              "-o",
              path,
            ]),
            "export",
            say,
          );
        };
        if (format === "pdf")
          (await withModuleContentDrawn(session, write)).notes.forEach(note);
        else await write();
        return wrote();
      }
      const exporter = h
        .exportersContributed()
        .find(
          (e) =>
            e.id === fmt ||
            e.extension.replace(/^\./, "").toLowerCase() === format,
        );
      if (!exporter) {
        const known = [
          "pdf",
          "idml",
          "paged",
          ...h.exportersContributed().map((e) => `${e.id} (${e.extension})`),
        ];
        throw new CliError(
          EXIT.usage,
          `no exporter for "${fmt}" — known: ${known.join(", ")}`,
        );
      }
      const result = await exporter.export();
      if (!result)
        throw new CliError(EXIT.failed, `${exporter.id}: nothing to export`);
      writeOutput(path, result.bytes);
      return { ...wrote(), format: exporter.extension.replace(/^\./, "") };
    },
    dispose() {
      h.dispose();
    },
  };
  return session;
}

/** The installed engine's version, for `--version` (no boot). */
export function engineVersionOnDisk(from = packageRoot()): string | null {
  const req = createRequire(join(from, "package.json"));
  for (const name of ENGINE_PACKAGES) {
    try {
      const pj = req.resolve(`${name}/package.json`);
      if (!existsSync(join(dirname(pj), "paged_canvas_wasm_bg.wasm"))) continue;
      return (JSON.parse(readFileSync(pj, "utf8")) as { version: string })
        .version;
    } catch {
      /* the next package */
    }
  }
  return null;
}

export const baseName = (path: string): string => basename(path, extname(path));

let cliTransport: AiTransport | null = null;

/** `paged.ai.complete` for CLI scripts: straight to Anthropic with
 *  ANTHROPIC_API_KEY or an `ant auth login` profile. */
function cliComplete(prompt: string) {
  cliTransport ??= createDirectTransport({ catalog: ENGINE_CATALOG });
  return complete(cliTransport, prompt);
}
