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

// The typed engine FACADE + boot. The Rust wasm (docx-js over doc-file) does
// ALL the Word work: it reads a file into a whole `.paged` document or into
// page items, and writes a Word file from a `.paged` document (doc ADR 631).
// This is a thin TS shape over it (CLAUDE.md hard rule: no DOCX semantics in
// TS).
//
// BOOT. The artifact is the wasm-bindgen `--target web` glue (bin/docx_js.js +
// bin/docx_js_bg.wasm, produced by scripts/build-wasm.sh). We DON'T use the
// host's loadBundleWasm (it instantiates a RAW module — no wbindgen imports); we
// load the glue in the bundle realm through @paged-media/wasm-boot: once per
// realm (every boot path shares the one instantiation), browser vs Node. Until
// the artifact exists the dynamic import REJECTS — boot surfaces that honestly.

import type { Diagnostic, LoweredDoc } from "@paged-media/doc-host-model";
import { parseLoweredDoc } from "@paged-media/doc-host-model";
import {
  wasmBindgenModule,
  type WasmBindgenGlue,
} from "@paged-media/wasm-boot";

const ENGINE_NOT_BUILT =
  "paged.doc engine wasm not built — run scripts/build-wasm.sh";

/** The wasm-bindgen `DocEngine` (snake_case surface from docx-js/src/lib.rs). */
interface WasmDocEngine {
  load_docx(bytes: Uint8Array): void;
  open_document(
    bytes: Uint8Array,
    name: string,
  ): { readonly paged: Uint8Array; readonly report: string; free(): void };
  place_document(
    bytes: Uint8Array,
    name: string,
  ): { readonly snippet: string; readonly report: string; free(): void };
  lowered_json(): string;
  save_object_edits(editsJson: string): Uint8Array;
  last_save_skips(): string;
  set_mid_page_columns(on: boolean): void;
  set_placed(on: boolean): void;
  free(): void;
}

/** The `--target web` glue module shape. */
interface DocWasmModule extends WasmBindgenGlue {
  DocEngine: new () => WasmDocEngine;
  exportDocument(
    paged: Uint8Array,
    of: string | undefined,
    colorsJson: string,
  ): {
    readonly bytes: Uint8Array;
    readonly fileName: string | undefined;
    readonly losses: string;
    free(): void;
  };
  textCopy(bytes: Uint8Array, name: string): string;
  embeddedFonts(docx: Uint8Array): {
    readonly faces: string;
    readonly data: Uint8Array;
    free(): void;
  };
}

/** What reading a file did (doc ADR 616, doc-file `OpenReport`). */
export interface FileReport {
  format: "docx" | "docm" | "dotx" | "dotm" | "rtf" | "odt";
  /** A template (or an .ott) opened as a new document: saving writes a
   *  new .docx, never the file it came from. */
  untitled: boolean;
  /** The package carries macros (kept, never run). */
  macros: boolean;
  /** The name the document saves under. */
  saveName: string;
  /** What the document states differently from Word, or leaves out. */
  losses: Diagnostic[];
}

/** What opening a file as the document did. */
export interface OpenReport extends FileReport {
  /** The stories its text is in, one per section that starts a page. */
  stories: string[];
  /** The frame the text starts in, which names the Word file. */
  frame: string;
}

/** What placing a file on a page did. */
export interface PlaceReport extends FileReport {
  /** Which of the placed items its text is in, back to front. */
  frame: number;
}

/** A document's embedded faces it may use, decoded (doc ADR 626). */
export interface DocFonts {
  faces: Array<{
    family: string;
    /** `Regular`, `Bold`, `Italic` or `Bold Italic` (a run's FontStyle). */
    style: string;
    offset: number;
    length: number;
  }>;
  data: Uint8Array;
}

/** A file's text to paste at a caret (engine ADR 1517). */
export interface TextCopy {
  text: string;
  /** Its formatting, for `formatInsertedText`. */
  formatting: string;
  /** The styles it names, as a snippet without items. */
  styles: string;
  paragraphs: number;
}

/** A written Word file. */
export interface WordFile {
  bytes: Uint8Array;
  fileName: string;
  /** What it does not say as the document does. */
  losses: Diagnostic[];
}

/** How a persisted Word document was read (doc-state.ts). */
export interface ReadAs {
  /** A mid-page column change is span/split columns, not a page break. */
  midPageColumns: boolean;
  /** It is placed in another document: its sections are one text. */
  placed: boolean;
}

/** A stable camelCase facade the rest of the bundle codes against. */
export class DocEngine {
  private constructor(private readonly inner: WasmDocEngine) {}

  static async boot(): Promise<DocEngine> {
    const mod = await loadModule();
    return new DocEngine(new mod.DocEngine());
  }

  /** Load a `.docx`; throws with the engine's message on a hard failure. */
  loadDocx(bytes: Uint8Array, as?: ReadAs): void {
    this.inner.load_docx(bytes);
    if (!as) return;
    this.inner.set_mid_page_columns(as.midPageColumns);
    this.inner.set_placed(as.placed);
  }

  /** Read a file of any format paged.doc reads (doc ADR 616) into a whole
   *  document: the bytes decide the format, and a .doc is refused (throws
   *  with what to do instead). */
  open(
    bytes: Uint8Array,
    name: string,
  ): { paged: Uint8Array; report: OpenReport } {
    const out = this.inner.open_document(bytes, name);
    try {
      return { paged: out.paged, report: JSON.parse(out.report) as OpenReport };
    } finally {
      out.free();
    }
  }

  /** Read such a file into page items for `pasteElements`. */
  place(
    bytes: Uint8Array,
    name: string,
  ): { snippet: string; report: PlaceReport } {
    const out = this.inner.place_document(bytes, name);
    try {
      return {
        snippet: out.snippet,
        report: JSON.parse(out.report) as PlaceReport,
      };
    } finally {
      out.free();
    }
  }

  /** The Tier-0 lowering of the document it holds. */
  lowered(): LoweredDoc {
    return parseLoweredDoc(this.inner.lowered_json());
  }

  /**
   * The object model's writes, saved as a targeted patch: run texts and merge
   * field results, addressed in lowered story coordinates. The engine picks
   * the runs a merge field's result spans and never touches its field code;
   * only the changed `w:t` are rewritten. Throws with the engine's reason
   * (no such block / run / field, a table cell). `skips` is the patcher's
   * refusal ledger.
   */
  saveObjectEdits(edits: {
    runs?: ReadonlyArray<{ block: number; run: number; text: string }>;
    mergeFields?: ReadonlyArray<{
      block: number;
      occurrence: number;
      value: string;
    }>;
    /** Body paragraph blocks removed whole (a list's items taken away). */
    deleteParagraphs?: ReadonlyArray<number>;
    /** Paragraphs added after block `after`, each a copy of block
     *  `source`'s paragraph and first-run properties carrying `text` (a
     *  list's items added; a section-ending source is refused). */
    cloneParagraphs?: ReadonlyArray<{
      source: number;
      after: number;
      text: string;
    }>;
  }): { bytes: Uint8Array; skips: string[] } {
    const bytes = this.inner.save_object_edits(JSON.stringify(edits));
    return { bytes, skips: JSON.parse(this.inner.last_save_skips()) };
  }

  dispose(): void {
    this.inner.free();
  }
}

/** Write the Word document in the container `paged`: the one it was opened
 *  from, or the one the frame `of` holds; a new one when it came from none.
 *  `colors` is the sRGB (`RRGGBB`) each swatch shows as, by id. */
export async function writeWord(
  paged: Uint8Array,
  of: string | undefined,
  colors: Record<string, string>,
): Promise<WordFile> {
  const mod = await loadModule();
  const out = mod.exportDocument(paged, of, JSON.stringify(colors));
  try {
    return {
      bytes: out.bytes,
      fileName: out.fileName ?? "document.docx",
      losses: JSON.parse(out.losses) as Diagnostic[],
    };
  } finally {
    out.free();
  }
}

/** A file's text, to be pasted at a caret. */
export async function readText(
  bytes: Uint8Array,
  name: string,
): Promise<TextCopy> {
  const mod = await loadModule();
  return JSON.parse(mod.textCopy(bytes, name)) as TextCopy;
}

/** The faces of the Word file a document keeps, for one saved before it
 *  carried them itself (engine ADR 1535). */
export async function readEmbeddedFonts(docx: Uint8Array): Promise<DocFonts> {
  const mod = await loadModule();
  const out = mod.embeddedFonts(docx);
  try {
    return {
      faces: JSON.parse(out.faces) as DocFonts["faces"],
      data: out.data,
    };
  } finally {
    out.free();
  }
}

/** The one instantiation per realm (wasm-boot's single flight). */
const loadModule = wasmBindgenModule<DocWasmModule>({
  // @ts-ignore: bin/docx_js.js is built by scripts/build-wasm.sh, absent from the source tree.
  glue: () => import("../bin/docx_js.js"),
  // @ts-ignore: `?url` is a bundler affordance (Vite resolves it), untyped.
  wasmUrl: () => import("../bin/docx_js_bg.wasm?url"),
  wasmFile: () => new URL("../bin/docx_js_bg.wasm", import.meta.url),
  notBuilt: ENGINE_NOT_BUILT,
});
