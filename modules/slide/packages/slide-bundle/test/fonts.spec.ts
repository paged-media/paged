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

// The fonts a deck embeds reach the document (ADR 707): File ▸ Open hands
// every face the licence allows to the host's document-font door before the
// document opens, says what the host refused, and a deck document opened
// later gets its faces again from the source deck it keeps. The engine is
// the real slide wasm over the PowerPoint-authored `fonts` fixture; the host
// is a recording fake.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";
import { unzip } from "@paged-media/helpers";
import { waitFor, inertSurface } from "@paged-media/test-kit";

import type {
  BundleHost,
  Diagnostic,
  Disposable,
  ImporterContribution,
} from "@paged-media/plugin-api";

import {
  activate,
  FONT_DIAGNOSTICS,
  REPORT_PART,
  SOURCE_PART,
} from "../src/activate";
import type { DocumentFontOutcome } from "../src/fonts";

const FONTS = new Uint8Array(
  readFileSync(
    new URL("../../../slide-conformance/fixtures/fonts.pptx", import.meta.url),
  ),
);

interface Call {
  family: string;
  style?: string;
  magic: string;
}

function fontHost(options: {
  door?: boolean;
  answer?: (family: string, style?: string) => DocumentFontOutcome;
  source?: Uint8Array | null;
}) {
  const features = new Set([
    "contribute.importer@1",
    "document.openNative@1",
    "storage.parts@1",
    "document.onDidOpen@1",
    ...(options.door === false ? [] : ["assets.documentFont@1"]),
  ]);
  const importers: ImporterContribution[] = [];
  const calls: Call[] = [];
  const opens: Uint8Array[] = [];
  const parts = new Map<string, Uint8Array>();
  if (options.source) parts.set(SOURCE_PART, options.source);
  const diagnostics = new Map<string, Diagnostic[]>();
  const opened: Array<(e: { returning?: boolean }) => void> = [];
  const host = {
    log: { debug() {}, info() {}, warn() {}, error() {} },
    supports: (f: string) => features.has(f),
    contribute: inertSurface({
      importer(c: ImporterContribution): Disposable {
        importers.push(c);
        return { dispose() {} };
      },
    }),
    assets: {
      async registerDocumentFont(
        bytes: Uint8Array,
        family: string,
        style?: string,
      ) {
        const magic = Array.from(bytes.subarray(0, 4)).join(",");
        calls.push({ family, style, magic });
        return (
          options.answer?.(family, style) ?? {
            status: "registered",
            pageIds: [],
          }
        );
      },
    },
    nativeDocument: {
      async open(paged: Uint8Array) {
        opens.push(paged);
      },
    },
    document: inertSurface({
      activeId: () => "doc-1",
      async mutate() {
        return { applied: true, createdId: null, pageIds: [] };
      },
      // An empty document: the fingerprints the importer keeps are read here.
      tree: async () => [],
      elementGeometry: async () => [],
      collection: async () => [],
      frameChain: async () => [],
      storyContent: async () => null,
      onDidOpen(listener: (e: { returning?: boolean }) => void): Disposable {
        opened.push(listener);
        return { dispose() {} };
      },
    }),
    parts: {
      async read(path: string) {
        return parts.get(path) ?? null;
      },
      async write(path: string, bytes: Uint8Array) {
        parts.set(path, bytes);
      },
    },
    diagnostics: {
      set(key: string, d: Diagnostic[]) {
        diagnostics.set(key, d);
      },
    },
  } as unknown as BundleHost;
  return {
    host,
    importers,
    calls,
    opened: opens,
    diagnostics,
    parts,
    fireOpened: (e: { returning?: boolean } = {}) =>
      opened.forEach((l) => l(e)),
  };
}

const STYLES = [
  "Caveat Regular",
  "Caveat Bold",
  "Gloria Hallelujah Regular",
  "Lato Regular",
  "Lato Bold",
  "Lato Italic",
  "Lato Bold Italic",
];

describe("a deck's embedded fonts", () => {
  it("are in the document the deck opens as, and handed to nobody", async () => {
    const r = fontHost({});
    activate(r.host);
    await r.importers[0].import({
      name: "fonts.pptx",
      bytes: FONTS,
      mimeType: "",
    });
    expect(r.calls).toEqual([]);
    const parts = Object.fromEntries(await unzip(r.opened[0]));
    const list = JSON.parse(
      new TextDecoder().decode(parts["paged/core/fonts/fonts.json"]),
    ) as { faces: { family: string; style: string; part: string }[] };
    expect(list.faces.map((f) => `${f.family} ${f.style}`).sort()).toEqual(
      [...STYLES].sort(),
    );
    for (const f of list.faces)
      expect([...parts[f.part].subarray(0, 4)]).toEqual([0, 1, 0, 0]);
  });

  it("are named when the host refuses one", async () => {
    const r = fontHost({
      source: FONTS,
      answer: (family, style) =>
        family === "Lato" && style === "Bold"
          ? { status: "refused", reason: "over the per-face cap" }
          : family === "Caveat"
            ? { status: "held" }
            : { status: "registered", pageIds: [] },
    });
    activate(r.host);
    await waitFor(() =>
      expect(r.diagnostics.get(FONT_DIAGNOSTICS)).toHaveLength(1),
    );
    const [warning] = r.diagnostics.get(FONT_DIAGNOSTICS)!;
    expect(warning.message).toContain(
      "“Lato” (Bold) was not loaded: over the per-face cap",
    );
    expect(warning.message).toContain("substitute");
  });

  it("come back from the kept source deck when a deck document is opened again", async () => {
    // A deck document already open when the bundle activates.
    const r = fontHost({ source: FONTS });
    activate(r.host);
    await waitFor(() => expect(r.calls).toHaveLength(STYLES.length));
    expect(r.diagnostics.get(FONT_DIAGNOSTICS)).toEqual([]);
    // And one opened later.
    r.fireOpened();
    await waitFor(() => expect(r.calls).toHaveLength(2 * STYLES.length));
    // One come back to has kept its faces.
    r.fireOpened({ returning: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(r.calls).toHaveLength(2 * STYLES.length);
  });

  it("are left alone for a document that is not a deck", async () => {
    const r = fontHost({ source: null });
    activate(r.host);
    r.fireOpened();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(r.calls).toEqual([]);
    expect(r.diagnostics.has(FONT_DIAGNOSTICS)).toBe(false);
  });

  it("are left alone for a deck document that carries them itself", async () => {
    const r = fontHost({ source: FONTS });
    const report = { embeddedFonts: [{ family: "Lato", style: "Bold" }] };
    r.parts.set(REPORT_PART, new TextEncoder().encode(JSON.stringify(report)));
    activate(r.host);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(r.calls).toEqual([]);
  });
});
