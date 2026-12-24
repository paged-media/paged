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

// What the engine needs besides the HTML: the FACES the source names and the
// SUB-RESOURCES it points at. The engine never touches the network
// (web-render `resources.rs`); this module hands it bytes from the document:
//
//   · faces — every family the source's CSS names that the host's asset
//     store serves (`host.assets.getFontFace`, document fonts), in the styles
//     the source uses (regular, bold, italic), registered ONCE per engine so
//     runs shape in their real face;
//   · resources — every relative URL the source writes (`<img src>`,
//     `<link rel=stylesheet href>`, CSS `url()` and `@import`, recursively
//     through loaded stylesheets) read from the container
//     (`resources/<path>`, source-part.ts), and `paged-image:<element id>`
//     from the asset store's placed images. `data:` URIs the engine decodes
//     itself. Each is registered once per engine.
//
// The canvas draws the engine's text items itself, resolving each family
// through the host. So every face the engine shapes with — the bundled face
// (the engine's fallback for every family nobody registered) and the
// document faces above — is also handed to the host's scene-layer face table
// (`host.assets.registerFont`, `assets.registerFont@1`), once per host. Those
// faces reach scene-layer text only, never the document's layout, its Fonts
// panel or preflight. They are given back on deactivation
// (`releaseSceneFaces`).
//
// A source's own `@font-face` rules load their faces through the resource
// provider (container parts, `data:` URLs), so the engine lays text out in
// them; the same bytes go to the scene-layer face table under the family the
// CSS declares (and the face's own family, which is what the engine names on
// a run shaped with it), in the rule's weight and style — once per host,
// family, style and bytes. Each render records which frame used which face;
// a face no frame uses any more is given back (`retainSceneFaces`, after
// each auto-render pass). A face over the asset budget, or one only in a
// format the canvas cannot take (WOFF, WOFF2), is said as a problem.
//
// Several documents may be open, and all render through the one engine and
// the one face table. `host` is therefore the document the render is for
// (open-document.ts): the same URL names another file in another document,
// so a render first puts its own document's bytes back where another's were,
// and what a rule resolved to and which frame uses which face are kept per
// document. The engine cannot forget a font, so a family one document has
// and another lacks keeps the first one's face.
//
// After a render the engine reports what did not load; `resourceDiagnostics`
// turns that into problems. `faceDiagnostics` turns the host's submit reply
// (`fontFallbacks`, protocol 68) into problems. With the bundled face in the
// host's table every fallback is a real problem; on a host that cannot take
// scene faces the bundled face's fallback is expected (it draws in the
// document default face, which is that same face in a new document) and is
// not reported.

import { defineMessages, t, formatFixed } from "@paged-media/strings";
import type {
  BundleHost,
  Disposable,
  SceneLayerSubmitResult,
} from "@paged-media/plugin-api";
import { dataUrlBytes } from "@paged-media/helpers";
import { ASSET_BUDGETS } from "@paged-media/plugin-sdk";
import { familiesUsed, type WebDiagnostic } from "../../web-model/src";

import {
  bytesHash,
  fontFaceRules,
  fontFormat,
  sfntFamily,
  type CssFace,
} from "./css-faces";
import type { WebEngine } from "./engine-loader";
import { editorHost, stillOpen } from "./open-document";
import { readResourcePart } from "./source-part";

const M = defineMessages("web.resources", {
  faceTooLarge:
    "font face “{family}” ({size} MB) is over the canvas's {limit} MB limit for one face — the canvas draws its text in the default font",
  faceFormat:
    "font face “{family}” is a {format} file — the canvas takes TrueType or OpenType faces only; store a .ttf or .otf source beside it",
  networkResource:
    "“{url}” is not loaded: a web frame loads nothing from the network — store it with the document",
  missingResource: "resource “{url}” is not in the document — it is not shown",
  missingFont:
    "font “{face}” is not in the document — the canvas draws it in the default font",
});

type InputsHost = Pick<BundleHost, "supports" | "assets" | "parts" | "log">;

/** The family the engine's bundled face registers under. */
export const BUNDLED_FAMILY = "Inter";

/** The most resources one source may pull in (a stylesheet chain cannot
 *  loop the reader forever). */
const MAX_RESOURCES = 64;

/** The faces asked of each document's asset store, per engine. */
const facesAsked = new WeakMap<WebEngine, WeakMap<object, Set<string>>>();

/** Styles to ask the asset store for, beyond the family's default face. */
function stylesUsed(doc: string): (string | undefined)[] {
  const bold =
    /<(b|strong|h[1-6]|th)[\s>]|font-weight\s*:\s*(bold|bolder|[6-9]00)\b/i.test(
      doc,
    );
  const italic =
    /<(i|em|cite|var|dfn|address)[\s>]|font-style\s*:\s*(italic|oblique)\b/i.test(
      doc,
    );
  const out: (string | undefined)[] = [undefined];
  if (bold) out.push("Bold");
  if (italic) out.push("Italic");
  if (bold && italic) out.push("Bold Italic");
  return out;
}

// ------------------------------------------------------ scene-layer faces

/** The faces this bundle handed a host's scene-layer face table, per host:
 *  `family\0style` → the registration (resolves `null` when refused). */
const sceneFaces = new WeakMap<
  object,
  Map<string, Promise<Disposable | null>>
>();

function sceneFaceTable(host: object): Map<string, Promise<Disposable | null>> {
  const editor = editorHost(host);
  let table = sceneFaces.get(editor);
  if (!table) {
    table = new Map();
    sceneFaces.set(editor, table);
  }
  return table;
}

/** Whether the host takes scene-layer faces (probed once per host). */
const sceneFaceDoor = new WeakMap<object, boolean>();

function takesSceneFaces(host: InputsHost): boolean {
  let door = sceneFaceDoor.get(host);
  if (door === undefined) {
    door = host.supports("assets.registerFont@1");
    sceneFaceDoor.set(host, door);
  }
  return door;
}

/** Hand one face to the host's scene-layer face table (once per host per
 *  family and style). A host without the door, or one that refuses the face,
 *  leaves scene text in its fallback face. */
async function shareSceneFace(
  host: InputsHost,
  bytes: Uint8Array,
  family: string,
  style?: string,
): Promise<void> {
  if (!takesSceneFaces(host)) return;
  const table = sceneFaceTable(host);
  const key = faceKey(family, style);
  if (table.has(key)) {
    await table.get(key);
    return;
  }
  const pending = host.assets
    .registerFont(bytes, family, style)
    .catch((err: unknown) => {
      host.log.warn(
        `web engine: the canvas cannot take the face ${family} ${style ?? ""}: ${String(err)}`,
      );
      return null;
    });
  table.set(key, pending);
  await pending;
}

const faceKey = (family: string, style?: string) =>
  `${family.toLowerCase()}\u0000${style ?? ""}`;

/** Whether the host's scene-layer face table holds the bundled face. */
async function bundledFaceShared(host: object): Promise<boolean> {
  const pending = sceneFaces
    .get(editorHost(host))
    ?.get(faceKey(BUNDLED_FAMILY));
  return pending !== undefined && (await pending) !== null;
}

const bundledShared = new WeakMap<object, boolean>();

/** Hand the engine's bundled face to the host (once per host). */
async function shareBundledFace(
  host: InputsHost,
  engine: WebEngine,
): Promise<void> {
  if (!engine.bundledFont || !takesSceneFaces(host)) return;
  if (!sceneFaceTable(host).has(faceKey(BUNDLED_FAMILY))) {
    const bytes = engine.bundledFont();
    if (!bytes || bytes.byteLength === 0) return;
    await shareSceneFace(host, bytes, BUNDLED_FAMILY);
  }
  bundledShared.set(editorHost(host), await bundledFaceShared(host));
}

/** Give back every face this bundle handed the host (deactivation).
 *  Resolves once each registration has settled and been disposed. */
export async function releaseSceneFaces(host: object): Promise<void> {
  const editor = editorHost(host);
  const table = sceneFaces.get(editor);
  const css = cssFaces.get(editor);
  sceneFaces.delete(editor);
  cssFaces.delete(editor);
  bundledShared.delete(editor);
  const pending = [...(table?.values() ?? []), ...(css?.shared.values() ?? [])];
  await Promise.all(pending.map((p) => p.then((d) => d?.dispose())));
}

// ------------------------------------------------- @font-face scene faces

/** A rule's face as read from the document: its bytes, or why the canvas
 *  cannot take it. */
interface ResolvedFace {
  bytes: Uint8Array | null;
  diagnostic: WebDiagnostic | null;
}

/** One document's: what each `@font-face` rule resolved to, and which faces
 *  each rendering frame used. */
interface DocumentFaces {
  resolved: Map<string, ResolvedFace>;
  users: Map<string, Set<string>>;
}

/** Per host: the faces `@font-face` rules handed over (`family\0style\0hash`
 *  → registration), and what each open document has of them. */
interface CssFaceState {
  shared: Map<string, Promise<Disposable | null>>;
  documents: Map<object, DocumentFaces>;
}

const cssFaces = new WeakMap<object, CssFaceState>();

function cssFaceState(host: object): CssFaceState {
  const editor = editorHost(host);
  let state = cssFaces.get(editor);
  if (!state) {
    state = { shared: new Map(), documents: new Map() };
    cssFaces.set(editor, state);
  }
  return state;
}

function documentFaces(state: CssFaceState, host: object): DocumentFaces {
  let faces = state.documents.get(host);
  if (!faces) {
    faces = { resolved: new Map(), users: new Map() };
    state.documents.set(host, faces);
  }
  return faces;
}

/** What `host`'s document has of them, or undefined before its first. */
const facesHeld = (host: object): DocumentFaces | undefined =>
  cssFaces.get(editorHost(host))?.documents.get(host);

const MB = 1024 * 1024;

const faceProblem = (message: string): WebDiagnostic => ({
  severity: "warning",
  message,
  source: "render",
});

/** The bytes of a rule's face: its first TrueType/OpenType source the
 *  document holds (a container part or a `data:` URL). `null` bytes with a
 *  diagnostic when the face cannot reach the canvas; `null` when nothing
 *  is held yet (not remembered, so a part stored later is read). */
async function resolveFace(
  host: InputsHost,
  rule: CssFace,
): Promise<ResolvedFace | null> {
  let other: string | null = null;
  for (const src of rule.srcs) {
    let bytes: Uint8Array | null = null;
    if (/^data:/i.test(src)) bytes = dataUrlBytes(src);
    else {
      const path = relativePath(src, rule.base);
      if (path !== null) bytes = await readResourcePart(host, path);
    }
    if (!bytes || bytes.byteLength === 0) continue;
    const format = fontFormat(bytes);
    if (format === "sfnt") {
      if (bytes.byteLength > ASSET_BUDGETS.maxFontFaceBytes) {
        return {
          bytes: null,
          diagnostic: faceProblem(
            t(M.faceTooLarge, {
              family: rule.family,
              size: formatFixed(bytes.byteLength / MB, 1),
              limit: (ASSET_BUDGETS.maxFontFaceBytes / MB).toFixed(0),
            }),
          ),
        };
      }
      return { bytes, diagnostic: null };
    }
    other ??= format;
  }
  if (other === "woff" || other === "woff2") {
    return {
      bytes: null,
      diagnostic: faceProblem(
        t(M.faceFormat, { family: rule.family, format: other.toUpperCase() }),
      ),
    };
  }
  return null;
}

/** Hand the faces of `rules` to the host's scene-layer face table (once per
 *  host, family, style and bytes), recording them as used by `user` (a
 *  rendering frame). Answers the problems: faces that cannot reach the
 *  canvas. */
async function shareCssFaces(
  host: InputsHost,
  rules: CssFace[],
  user: string | undefined,
): Promise<WebDiagnostic[]> {
  if (rules.length === 0) {
    // Nothing to hand over: the frame now uses no face (no door is asked).
    if (user !== undefined) facesHeld(host)?.users.set(user, new Set());
    return [];
  }
  if (!takesSceneFaces(host)) return [];
  const state = cssFaceState(host);
  const mine = documentFaces(state, host);
  const diagnostics: WebDiagnostic[] = [];
  const faces: {
    key: string;
    family: string;
    style?: string;
    bytes: Uint8Array;
  }[] = [];
  for (const rule of rules) {
    const ruleKey = [
      rule.family,
      rule.style ?? "",
      rule.base,
      ...rule.srcs,
    ].join("\u0000");
    let resolved = mine.resolved.get(ruleKey) ?? null;
    if (!resolved) {
      resolved = await resolveFace(host, rule);
      if (resolved) mine.resolved.set(ruleKey, resolved);
    }
    if (!resolved) continue;
    if (resolved.diagnostic) diagnostics.push(resolved.diagnostic);
    const bytes = resolved.bytes;
    if (!bytes) continue;
    const hash = bytesHash(bytes);
    // The family the CSS declares, and the face's own family — the engine
    // names a run shaped with an `@font-face` face by the face's own name.
    const own = sfntFamily(bytes);
    const families = [rule.family];
    if (own && own.toLowerCase() !== rule.family.toLowerCase())
      families.push(own);
    for (const family of families) {
      faces.push({
        key: `${faceKey(family, rule.style)}\u0000${hash}`,
        family,
        style: rule.style,
        bytes,
      });
    }
  }
  if (user !== undefined)
    mine.users.set(user, new Set(faces.map((f) => f.key)));
  for (const face of faces) {
    let pending = state.shared.get(face.key);
    if (!pending) {
      pending = host.assets
        .registerFont(face.bytes, face.family, face.style)
        .catch((err: unknown) => {
          host.log.warn(
            `web engine: the canvas cannot take the face ${face.family} ${face.style ?? ""}: ${String(err)}`,
          );
          return null;
        });
      state.shared.set(face.key, pending);
    }
    await pending;
  }
  return diagnostics;
}

/** A face this bundle holds the bytes of, with the style it was declared in
 *  (none for the bundled face, which is one variable face). */
export interface HeldFace {
  style?: string;
  bytes: Uint8Array;
}

/** The faces this bundle holds for `family`: the engine's bundled face, or
 *  the faces a source's `@font-face` rules loaded (matched by the family the
 *  CSS declares or the face's own, which is what a run shaped with it names).
 *  Empty when it holds none — a document face the asset store served is the
 *  document's already. */
export function heldFaces(
  host: object,
  engine: WebEngine,
  family: string,
): HeldFace[] {
  const want = family.toLowerCase();
  if (want === BUNDLED_FAMILY.toLowerCase()) {
    const bytes = engine.bundledFont?.() ?? null;
    return bytes && bytes.byteLength > 0 ? [{ bytes }] : [];
  }
  const out: HeldFace[] = [];
  const seen = new Set<string>();
  for (const [ruleKey, resolved] of facesHeld(host)?.resolved ?? []) {
    const bytes = resolved.bytes;
    if (!bytes) continue;
    const [declared, style] = ruleKey.split("\u0000");
    const own = sfntFamily(bytes);
    if (declared.toLowerCase() !== want && own?.toLowerCase() !== want)
      continue;
    const key = `${style}\u0000${bytesHash(bytes)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(style ? { style, bytes } : { bytes });
  }
  return out;
}

/** Keep the `@font-face` faces the frames in `live` used at their last
 *  render, and those the other open documents' frames use, and give back
 *  every other one (the auto renderer calls this after each pass with the
 *  web frames it found). */
export async function retainSceneFaces(
  host: object,
  live: Iterable<string>,
): Promise<void> {
  const state = cssFaces.get(editorHost(host));
  if (!state) return;
  const keep = new Set(live);
  const mine = state.documents.get(host);
  for (const user of [...(mine?.users.keys() ?? [])])
    if (!keep.has(user)) mine?.users.delete(user);
  const used = new Set<string>();
  for (const [document, faces] of [...state.documents]) {
    if (!stillOpen(document)) {
      state.documents.delete(document);
      continue;
    }
    for (const keys of faces.users.values()) for (const k of keys) used.add(k);
  }
  const gone: Promise<Disposable | null>[] = [];
  for (const [key, pending] of [...state.shared]) {
    if (used.has(key)) continue;
    state.shared.delete(key);
    gone.push(pending);
  }
  await Promise.all(gone.map((p) => p.then((d) => d?.dispose())));
}

/** Register the faces the engine shapes with: the document faces the source
 *  names (with the engine once per engine, with the host's scene-layer face
 *  table once per host) and the bundled face (with the host). Needs
 *  `assets.fonts@1` and an engine that takes faces for the document faces. */
export async function registerSourceFaces(
  host: InputsHost,
  engine: WebEngine,
  doc: string,
): Promise<void> {
  await shareBundledFace(host, engine);
  if (!engine.registerFont || !host.supports("assets.fonts@1")) return;
  const families = familiesUsed(doc);
  if (families.length === 0) return;
  let documents = facesAsked.get(engine);
  if (!documents) facesAsked.set(engine, (documents = new WeakMap()));
  let asked = documents.get(host);
  if (!asked) documents.set(host, (asked = new Set()));
  const styles = stylesUsed(doc);
  for (const family of families) {
    for (const style of styles) {
      const key = `${family.toLowerCase()}\u0000${style ?? ""}`;
      if (asked.has(key)) continue;
      asked.add(key);
      try {
        const face = await host.assets.getFontFace(family, style);
        if (face && face.bytes.byteLength > 0) {
          engine.registerFont(face.bytes, family);
          await shareSceneFace(host, face.bytes, family, style);
        }
      } catch (err) {
        host.log.debug(
          `web engine: no face for ${family} ${style ?? ""}: ${String(err)}`,
        );
      }
    }
  }
}

// --------------------------------------------------------------- resources

const SRC_ATTR =
  /<(?:img|source)\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const LINK_TAG = /<link\b[^>]*>/gi;
const HREF_ATTR = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;

const pick = (m: RegExpExecArray): string =>
  (m[1] ?? m[2] ?? m[3] ?? "").trim();

/** The URLs a document (HTML with inline CSS) or a stylesheet writes, in
 *  order, deduplicated. A scanner, not a parser: it never throws. */
export function resourceUrls(text: string): string[] {
  const out: string[] = [];
  const push = (u: string) => {
    if (u.length > 0 && !out.includes(u)) out.push(u);
  };
  let m: RegExpExecArray | null;
  SRC_ATTR.lastIndex = 0;
  while ((m = SRC_ATTR.exec(text)) !== null) push(pick(m));
  LINK_TAG.lastIndex = 0;
  while ((m = LINK_TAG.exec(text)) !== null) {
    if (!/\brel\s*=\s*["']?[^"'>]*\bstylesheet\b/i.test(m[0])) continue;
    const href = HREF_ATTR.exec(m[0]);
    if (href) push(pick(href as RegExpExecArray));
  }
  CSS_URL.lastIndex = 0;
  while ((m = CSS_URL.exec(text)) !== null) push(pick(m));
  CSS_IMPORT.lastIndex = 0;
  while ((m = CSS_IMPORT.exec(text)) !== null) push(pick(m));
  return out;
}

/** A source-relative URL's path (`./img/a.png?x` → `img/a.png`), resolved
 *  against `base` (the directory of the stylesheet that wrote it); `null`
 *  for a URL with a scheme, a protocol-relative or fragment-only URL. */
export function relativePath(url: string, base = ""): string | null {
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(url) ||
    url.startsWith("//") ||
    url.startsWith("#")
  )
    return null;
  const clean = url.split(/[?#]/)[0];
  const parts = (clean.startsWith("/") ? clean : base + clean).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.length > 0 ? out.join("/") : null;
}

const ASSET_IMAGE = /^paged-image:(.+)$/;

/** What the engine holds, by URL: whose document's bytes, and whether they
 *  are none, put there because that document has no such file and another's
 *  would be drawn in its place. */
interface Mounts {
  urls: Map<string, { of: object; none: boolean }>;
  /** The document whose resources go in now; null once two are at it. */
  by: object | null;
  /** The URLs of its last render it has no file for, beyond those the
   *  engine reports. */
  missing: string[];
}

const engineMounts = new WeakMap<WebEngine, Mounts>();

function mountsOf(engine: WebEngine): Mounts {
  let mounts = engineMounts.get(engine);
  if (!mounts) {
    mounts = { urls: new Map(), by: null, missing: [] };
    engineMounts.set(engine, mounts);
  }
  return mounts;
}

const NO_BYTES = new Uint8Array(0);

/** Rounds after which a render goes on with what the engine holds. */
const MAX_ROUNDS = 8;

/** Hand the engine the bytes of every resource the document points at that
 *  the document holds (container parts, asset-store images), once per
 *  engine, and again where it holds another document's. Stylesheets loaded
 *  this way are scanned for their own URLs. Answers the `@font-face` rules
 *  those stylesheets declare. */
export async function registerSourceResources(
  host: InputsHost,
  engine: WebEngine,
  doc: string,
): Promise<CssFace[]> {
  if (!engine.registerResource) return [];
  const mounts = mountsOf(engine);
  // Every read waits, and another document's render may take a URL back
  // meanwhile. The round nobody came into leaves them all this document's.
  for (let round = 1; ; round += 1) {
    mounts.by = host;
    mounts.missing = [];
    const faces = await mountResources(host, engine, doc, mounts);
    if (mounts.by === host || round === MAX_ROUNDS) return faces;
  }
}

/** Put `host`'s document's resources back for a render of `doc` that does
 *  not prepare the rest (the inspected render), where the engine holds
 *  another document's. */
export async function reclaimResources(
  host: InputsHost,
  engine: WebEngine,
  doc: string,
): Promise<void> {
  const mounts = mountsOf(engine);
  if (mounts.urls.size === 0 || mounts.by === host) return;
  await registerSourceResources(host, engine, doc);
}

async function mountResources(
  host: InputsHost,
  engine: WebEngine,
  doc: string,
  mounts: Mounts,
): Promise<CssFace[]> {
  const { urls } = mounts;
  const faces: CssFace[] = [];
  const queue: { url: string; base: string }[] = resourceUrls(doc).map(
    (url) => ({ url, base: "" }),
  );
  const seen = new Set<string>();
  while (queue.length > 0 && seen.size < MAX_RESOURCES) {
    const { url, base } = queue.shift()!;
    const asset = ASSET_IMAGE.exec(url);
    const key = asset ? url.split(/[?#]/)[0] : relativePath(url, base);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    const held = urls.get(key);
    const usable = !held || (held.of === host && !held.none);
    const known = usable && (engine.hasResource?.(key) ?? false);
    let bytes: Uint8Array | null = null;
    if (!known) {
      if (asset) {
        try {
          bytes = (await host.assets.getPlacedImage(asset[1]))?.bytes ?? null;
        } catch {
          bytes = null;
        }
      } else {
        bytes = await readResourcePart(host, key);
      }
      // Nothing under this URL: the engine reports it as not loaded, unless
      // it holds another document's file there, which must not be drawn.
      if (!bytes && !held) continue;
      engine.registerResource!(key, bytes ?? NO_BYTES);
      urls.set(key, { of: host, none: bytes === null });
      if (mounts.by !== host) mounts.by = null;
      if (!bytes) {
        mounts.missing.push(key);
        continue;
      }
    }
    // A stylesheet's own URLs resolve against its directory (scanned once,
    // when its bytes are read; remembered per engine after that).
    if (!asset && /\.css$/i.test(key)) {
      let nested = bytes ? undefined : sheetUrls(engine).get(key);
      if (!nested && bytes) {
        nested = resourceUrls(new TextDecoder().decode(bytes));
        sheetUrls(engine).set(key, nested);
      }
      const dir = key.includes("/")
        ? key.slice(0, key.lastIndexOf("/") + 1)
        : "";
      for (const u of nested ?? []) queue.push({ url: u, base: dir });
      let rules = bytes ? undefined : sheetFaces(engine).get(key);
      if (!rules && bytes) {
        rules = fontFaceRules(new TextDecoder().decode(bytes), dir);
        sheetFaces(engine).set(key, rules);
      }
      faces.push(...(rules ?? []));
    }
  }
  return faces;
}

const sheetFaceCache = new WeakMap<WebEngine, Map<string, CssFace[]>>();

function sheetFaces(engine: WebEngine): Map<string, CssFace[]> {
  let m = sheetFaceCache.get(engine);
  if (!m) {
    m = new Map();
    sheetFaceCache.set(engine, m);
  }
  return m;
}

const sheetUrlCache = new WeakMap<WebEngine, Map<string, string[]>>();

function sheetUrls(engine: WebEngine): Map<string, string[]> {
  let m = sheetUrlCache.get(engine);
  if (!m) {
    m = new Map();
    sheetUrlCache.set(engine, m);
  }
  return m;
}

/** Faces and resources for one render of `doc` (the composed document) by
 *  `user` (the frame id whose source renders; it keeps the source's
 *  `@font-face` faces on the canvas until `retainSceneFaces` no longer
 *  names it). Answers the problems of faces that cannot reach the canvas. */
export async function prepareEngineInputs(
  host: InputsHost,
  engine: WebEngine,
  doc: string,
  user?: string,
): Promise<WebDiagnostic[]> {
  await registerSourceFaces(host, engine, doc);
  const sheetRules = await registerSourceResources(host, engine, doc);
  const problems = await shareCssFaces(
    host,
    [...fontFaceRules(doc), ...sheetRules],
    user,
  );
  // Handing the faces over waits too: the URLs are this document's when the
  // engine is asked to render.
  if (mountsOf(engine).by !== host)
    await registerSourceResources(host, engine, doc);
  return problems;
}

/** The engine's report of what the last render could not load, as problems. */
export function resourceDiagnostics(engine: WebEngine): WebDiagnostic[] {
  const mounts = mountsOf(engine);
  const misses = [
    ...new Set([...(engine.takeResourceMisses?.() ?? []), ...mounts.missing]),
  ];
  return misses.map((url) => ({
    severity: "warning" as const,
    message: /^[a-z][a-z0-9+.-]*:\/\//i.test(url)
      ? t(M.networkResource, { url })
      : t(M.missingResource, { url }),
    source: "render" as const,
  }));
}

/** Whether a reported fallback names the bundled face. */
function isBundledFace(face: string): boolean {
  return face === BUNDLED_FAMILY || face.startsWith(`${BUNDLED_FAMILY} `);
}

/** The faces the host drew in its default font that are a problem (the
 *  protocol-68 submit reply), or null when the reply does not say (an older
 *  host). The bundled face's fallback is left out as `faceDiagnostics`
 *  says. */
export function fontFallbacksOf(
  reply: Partial<SceneLayerSubmitResult> | void | null | undefined,
  host: object,
): string[] | null {
  const raw: unknown = reply?.fontFallbacks;
  if (!Array.isArray(raw)) return null;
  const bundledExpected = bundledShared.get(editorHost(host)) !== true;
  return raw
    .filter((f): f is string => typeof f === "string")
    .filter((f) => !(bundledExpected && isBundledFace(f)));
}

/** The faces the host drew in its default font (the protocol-68 submit
 *  reply), as problems. Read defensively: an older host answers nothing.
 *  The bundled face's fallback is a problem only once `host` holds it in its
 *  scene-layer face table (a host without the door draws it in the default
 *  face, which is the same face in a new document). */
export function faceDiagnostics(
  reply: Partial<SceneLayerSubmitResult> | void | null | undefined,
  host: object,
): WebDiagnostic[] {
  return (fontFallbacksOf(reply, host) ?? []).map((face) => ({
    severity: "warning" as const,
    message: t(M.missingFont, { face }),
    source: "render" as const,
  }));
}
