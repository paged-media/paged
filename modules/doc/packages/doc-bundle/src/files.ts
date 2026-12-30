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

// Doc ADR 616 — the files paged.doc opens and writes, as host glue. The
// engine decides every format by its bytes: a template opens as a new
// untitled document, a .docm keeps its macros, RTF and OpenDocument become a
// .docx, a .doc is refused. It reads a file into a document, page items or
// text, and writes one from the document's `.paged` form (doc ADR 631); this
// file hands those to the host.

import type { LoweredDoc } from "@paged-media/doc-host-model";
import type { BundleHost, ElementId, PageId } from "@paged-media/plugin-api";
import { lossDiagnostics } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import {
  readText,
  writeWord,
  type DocEngine,
  type FileReport,
  type PlaceReport,
  type WordFile,
} from "./engine.js";
import { OUTLINE } from "./messages.js";

/** Diagnostics key for what reading the file said. */
export const FILE_DIAGNOSTICS_KEY = "media.paged.doc/file";
/** Diagnostics key for what the last written Word file leaves out. */
export const SAVE_DIAGNOSTICS_KEY = "media.paged.doc/save-back";

/** Extensions the Word importer claims (the engine refuses a .doc). */
export const WORD_EXTENSIONS = [
  ".docx",
  ".dotx",
  ".docm",
  ".dotm",
  ".rtf",
  ".doc",
] as const;

/** MIME types of those. */
export const WORD_MIME_TYPES = [
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
  "application/vnd.ms-word.document.macroEnabled.12",
  "application/vnd.ms-word.template.macroEnabled.12",
  "application/rtf",
  "text/rtf",
  "application/msword",
] as const;

/** Extensions and MIME types of the OpenDocument importer. */
export const ODT_EXTENSIONS = [".odt", ".ott"] as const;
export const ODT_MIME_TYPES = [
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.text-template",
] as const;

/** Publish what reading the file said (a template, macros, what was left
 *  out). */
export function reportFile(host: BundleHost, report: FileReport): void {
  host.diagnostics.set(FILE_DIAGNOSTICS_KEY, lossDiagnostics(report.losses));
}

/** Publish a refused file (a .doc). */
export function reportRefusal(host: BundleHost, message: string): void {
  host.diagnostics.set(FILE_DIAGNOSTICS_KEY, [
    { severity: "error" as const, message },
  ]);
}

/** A Word file placed on a page. */
export interface PlacedDoc {
  ir: LoweredDoc;
  report: PlaceReport;
  /** The frame its text is in. */
  frameId: ElementId;
  storyId: string | null;
}

/**
 * Place a file on the page in view (else the first), where its own first page
 * has its text: one undo step. The page takes the text's frame, the first
 * page's floats and text boxes, the styles it lacks and the Word file. Null
 * when there is no page or the engine refuses the items.
 */
export async function placeFile(
  host: BundleHost,
  engine: DocEngine,
  bytes: Uint8Array,
  name: string,
): Promise<PlacedDoc | null> {
  const { snippet, report } = engine.place(bytes, name);
  const meta = await host.document.meta();
  const pages = await host.document.collection<{ selfId: string }>("pages");
  const pageId: PageId | null = meta.activePage ?? pages[0]?.selfId ?? null;
  if (!pageId) {
    host.log.warn("paged.doc: no page to place into");
    return null;
  }
  const outcome = await host.document.mutate({
    op: "batch",
    args: {
      ops: [{ op: "pasteElements", args: { snippet, pageId } }],
      label: t(OUTLINE.insertStep),
    },
  });
  if (!outcome.applied) {
    host.log.warn(
      `paged.doc: the engine refused the file: ${JSON.stringify(outcome.error)}`,
    );
    return null;
  }
  const at = outcome.minted?.[report.frame];
  if (!at?.element) return null;
  return {
    ir: engine.lowered(),
    report,
    frameId: at.element,
    storyId: at.storyId ?? null,
  };
}

/** The sRGB (`RRGGBB`) every swatch of the document shows as, by id: the
 *  colours a Word file states. */
async function shownColors(host: BundleHost): Promise<Record<string, string>> {
  const swatches = await host.document.collection<{ selfId: string }>(
    "swatches",
  );
  const shown = await host.document.swatchDisplay(
    swatches.map((s) => s.selfId),
  );
  return Object.fromEntries(
    shown.map((d) => [d.id, d.rgbHex.replace(/^#/, "").toUpperCase()]),
  );
}

/**
 * The document on screen as a Word file: the one it was opened from, or the
 * one the frame `of` holds, with what changed since; a new one when it came
 * from none. `here` is `host` kept on that document. Throws with the engine's
 * reason, and when the host cannot serialize the document.
 */
export async function wordFile(
  host: BundleHost,
  here: BundleHost,
  of?: string | Promise<string | undefined>,
): Promise<WordFile> {
  if (!host.supports("documents.exportPaged@1"))
    throw new Error("this host cannot serialize its document");
  // Taken first: it is the document on screen now that is written.
  const serialized = host.documents.exportPaged();
  const [paged, colors] = await Promise.all([serialized, shownColors(here)]);
  const out = await writeWord(paged, await of, colors);
  here.diagnostics.set(SAVE_DIAGNOSTICS_KEY, lossDiagnostics(out.losses));
  return out;
}

/** Paste the text of `rtf` at the caret with its styles, in one undo step.
 *  Returns the number of paragraphs; 0 without a caret. */
export async function pasteRtf(host: BundleHost, rtf: string): Promise<number> {
  const caret = host.text.caret();
  if (!caret) return 0;
  const copy = await readText(new TextEncoder().encode(rtf), "paste.rtf");
  const [page] = await host.document.collection<{ selfId: string }>("pages");
  if (copy.text === "" || !page) return 0;
  const at = { storyId: caret.storyId, offset: caret.offset, cell: null };
  const outcome = await host.document.mutate({
    op: "batch",
    args: {
      ops: [
        // The styles it names, for a document without them.
        {
          op: "pasteElements",
          args: { snippet: copy.styles, pageId: page.selfId },
        },
        { op: "insertText", args: { ...at, text: copy.text } },
        {
          op: "formatInsertedText",
          args: { ...at, formatting: copy.formatting },
        },
      ],
    },
  });
  return outcome.applied ? copy.paragraphs : 0;
}
