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

// PURE derivations for the outline/styles panel — everything the panel shows
// comes from the RETAINED `LoweredDoc` (the engine's Tier-0 lowering) plus the
// placement record. No React: unit-testable as plain functions. The stores
// below keep one such record for each open document.

import { visibleText } from "../visible-text.js";
import { styleLabel } from "../word/format.js";
import type { Diagnostic, LoweredDoc } from "@paged-media/doc-host-model";
import { perDocument } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";
import { lossRank } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { OUTLINE } from "../messages.js";
import { storyBlocks, type StoryParagraphs } from "../story/story-model.js";

/** One outline row: a heading-styled paragraph or a table marker. */
export type OutlineEntry =
  | { kind: "heading"; level: number; text: string; blockIndex: number }
  | { kind: "table"; rows: number; cols: number; blockIndex: number };

export interface DocSummary {
  paragraphs: number;
  tables: number;
  images: number;
  hyperlinks: number;
  headings: number;
  /** `210 × 297 pt · 2 columns` line from the section geometry. */
  pageLine: string;
}

/** Cap the outline so a 1000-heading document cannot melt the panel. */
export const OUTLINE_CAP = 300;
const PREVIEW_CHARS = 80;

/** `ParagraphStyle/docx-Heading1` / a style NAMED "heading 2" → level. */
export function headingLevel(
  styleId: string | null | undefined,
  styleNameById: Map<string, string>,
  basedOnById?: Map<string, string | null | undefined>,
): number | null {
  // A paragraph with direct formatting gets a style of its own based on
  // the one it was given ("docx direct format 2", based on Heading 2): the
  // chain up to the heading style decides (a few steps at most).
  for (let id = styleId, step = 0; id && step < 8; step++) {
    const byId = /Heading\s*(\d+)?$/i.exec(id);
    if (byId) return byId[1] ? Number(byId[1]) : 1;
    const name = styleNameById.get(id);
    const byName = name ? /^heading\s*(\d+)?/i.exec(name.trim()) : null;
    if (byName) return byName[1] ? Number(byName[1]) : 1;
    id = basedOnById?.get(id) ?? null;
  }
  return null;
}

function paragraphText(runs: ReadonlyArray<{ text: string }>): string {
  const joined = visibleText(runs.map((r) => r.text).join(""));
  return joined.length > PREVIEW_CHARS
    ? `${joined.slice(0, PREVIEW_CHARS - 1)}…`
    : joined;
}

/** The name a person reads for the paragraph style `id`: the given style's
 *  for one made for direct formatting ("docx-auto-p3"), a plain
 *  word for the document defaults, else the style's own name. */
export function styleDisplayName(
  id: string,
  styles: ReadonlyArray<{
    id: string;
    name: string;
    basedOn?: string | null;
  }>,
): string {
  let at = styles.find((s) => s.id === id);
  for (let step = 0; at && /\/docx-auto-/.test(at.id) && step < 8; step++) {
    const base = at.basedOn;
    at = styles.find((s) => s.id === base);
  }
  return at ? styleLabel({ selfId: at.id, name: at.name }) : "";
}

export function styleNameById(ir: LoweredDoc): Map<string, string> {
  return new Map(ir.styles.map((s) => [s.id, s.name]));
}

/** Headings (indented by level) + tables, in document order, capped at
 *  `OUTLINE_CAP` (the panel says so when `length === OUTLINE_CAP`). */
export function outlineEntries(ir: LoweredDoc): OutlineEntry[] {
  const names = styleNameById(ir);
  const basedOn = new Map(ir.styles.map((x) => [x.id, x.basedOn]));
  const out: OutlineEntry[] = [];
  ir.story.blocks.forEach((block, blockIndex) => {
    if (out.length >= OUTLINE_CAP) return;
    if (block.kind === "table") {
      out.push({
        kind: "table",
        rows: block.rows,
        cols: block.cols,
        blockIndex,
      });
      return;
    }
    const level = headingLevel(block.paraStyleId, names, basedOn);
    if (level != null) {
      out.push({
        kind: "heading",
        level: Math.min(Math.max(level, 1), 6),
        text: paragraphText(block.runs) || t(OUTLINE.emptyHeading),
        blockIndex,
      });
    }
  });
  return out;
}

/** A heading of the document as it is now, and where its text is. */
export interface LiveHeading {
  level: number;
  text: string;
  storyId: string;
  /** Story offsets, as `viewport.revealText` takes them. */
  start: number;
  end: number;
}

/** The headings of `stories`, in order: the paragraphs in a heading style,
 *  or in one made for direct formatting on top of one. An empty one is
 *  about to be typed and is not listed yet. */
export function liveHeadings(
  stories: ReadonlyArray<{ storyId: string; content: StoryParagraphs }>,
  styles: ReadonlyArray<{
    selfId: string;
    name?: string | null;
    basedOn?: string | null;
  }>,
): LiveHeading[] {
  const names = new Map(styles.map((s) => [s.selfId, s.name ?? ""]));
  const basedOn = new Map(styles.map((s) => [s.selfId, s.basedOn]));
  return stories.flatMap(({ storyId, content }) =>
    storyBlocks(content).flatMap((b) => {
      const level = headingLevel(b.style, names, basedOn);
      const text = paragraphText([b]);
      return level === null || text.trim() === ""
        ? []
        : [{ level, text, storyId, start: b.start, end: b.end }];
    }),
  );
}

export function summarize(ir: LoweredDoc): DocSummary {
  let paragraphs = 0;
  let tables = 0;
  let images = 0;
  let hyperlinks = 0;
  let headings = 0;
  const names = styleNameById(ir);
  const basedOn = new Map(ir.styles.map((x) => [x.id, x.basedOn]));
  for (const block of ir.story.blocks) {
    if (block.kind === "table") {
      tables += 1;
      for (const cell of block.cells) {
        paragraphs += cell.paragraphs.length;
        for (const p of cell.paragraphs) {
          images += p.images?.length ?? 0;
          hyperlinks += p.runs.filter((r) => r.hyperlinkUrl).length;
        }
      }
      continue;
    }
    paragraphs += 1;
    images += block.images?.length ?? 0;
    hyperlinks += block.runs.filter((r) => r.hyperlinkUrl).length;
    if (headingLevel(block.paraStyleId, names, basedOn) != null) headings += 1;
  }
  const s = ir.section;
  const pageLine = t(OUTLINE.pageLine, {
    width: Math.round(s.pageWidthPt),
    height: Math.round(s.pageHeightPt),
    columns: s.columns,
  });
  return { paragraphs, tables, images, hyperlinks, headings, pageLine };
}

/** Diagnostics sorted left out → drawn differently → worth knowing (the
 *  ADR-007 payload, the SDK's loss order). */
export function sortedDiagnostics(ir: LoweredDoc): Diagnostic[] {
  return [...ir.diagnostics].sort(
    (a, b) => lossRank(a.severity) - lossRank(b.severity),
  );
}

/** What Word export keeps from the original instead of writing it from
 *  the canvas (Direct Layout 26.01): the import's notes on what is drawn
 *  approximately here and what is not shown here. Save-back splices only
 *  the edited text, runs, cells and styles into the kept file (doc ADR
 *  602), so neither is written from its stand-in. */
export function exportLimits(ir: LoweredDoc): {
  approximated: number;
  omitted: number;
} {
  let approximated = 0;
  let omitted = 0;
  for (const d of ir.diagnostics) {
    if (d.severity === "approximated") approximated += 1;
    else if (d.severity === "dropped") omitted += 1;
  }
  return { approximated, omitted };
}

// ── A minimal document store (activate writes, the panel subscribes) ──

export interface DocPanelDoc {
  fileName: string;
  ir: LoweredDoc;
  /** The placed frame's ElementId (opaque to the panel; handed back for
   *  `host.selection.set`). Null when placement failed. */
  frameId: unknown | null;
  storyId: string | null;
}

/** A one-sentence message the panel shows inline (a refused pick, a file
 *  the engine could not read) — the user never sees `host.log`. */
export interface DocPanelNotice {
  severity: "error" | "warning" | "info";
  message: string;
}

export interface DocStore {
  get(): DocPanelDoc | null;
  set(doc: DocPanelDoc | null): void;
  notice(): DocPanelNotice | null;
  setNotice(notice: DocPanelNotice | null): void;
  subscribe(listener: () => void): () => void;
}

export function createDocStore(): DocStore {
  let current: DocPanelDoc | null = null;
  let currentNotice: DocPanelNotice | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    get: () => current,
    set: (doc) => {
      current = doc;
      // A document arriving answers whatever the last notice was about.
      if (doc) currentNotice = null;
      emit();
    },
    notice: () => currentNotice,
    setNotice: (notice) => {
      currentNotice = notice;
      emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The panel's store: the one of the document on screen. `here` is that
 *  one itself, for work that goes on after the user has left it. */
export interface DocStores extends DocStore {
  here(): DocStore;
  dispose(): void;
}

export function createDocStores(host: BundleHost): DocStores {
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  const stores = perDocument(host, () => {
    const store = createDocStore();
    store.subscribe(emit);
    return store;
  });
  // After the stores' own turn, which lets go of a closed document's.
  const opened = host.document.onDidOpen(emit);
  return {
    here: () => stores.current,
    get: () => stores.current.get(),
    set: (doc) => stores.current.set(doc),
    notice: () => stores.current.notice(),
    setNotice: (notice) => stores.current.setNotice(notice),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      opened.dispose();
      stores.dispose();
      listeners.clear();
    },
  };
}

/** The story range of the `occurrence`-th paragraph (0-based) whose text
 *  is `text`, in a story's paragraphs as the engine holds them. Offsets
 *  count each paragraph's run text plus one paragraph mark. Null when the
 *  paragraph is not there (the story was edited, the heading deleted). */
export function paragraphRange(
  paragraphs: ReadonlyArray<{ runs: ReadonlyArray<{ text: string }> }>,
  text: string,
  occurrence = 0,
): { start: number; end: number } | null {
  let offset = 0;
  let seen = 0;
  const want = text.trim();
  for (const p of paragraphs) {
    const t = p.runs.map((r) => r.text).join("");
    if (t.trim() === want) {
      if (seen === occurrence) {
        const lead = t.length - t.trimStart().length;
        return { start: offset + lead, end: offset + lead + want.length };
      }
      seen += 1;
    }
    offset += t.length + 1;
  }
  return null;
}

/** The `occurrence`-th paragraph whose text is `text` across a document's
 *  stories in reading order (a standalone document has one story per Word
 *  section, and the outline counts its headings across all of them): the
 *  story that holds it and its range there. Null when none does. */
export function headingRangeIn(
  stories: ReadonlyArray<{
    storyId: string;
    paragraphs: ReadonlyArray<{ runs: ReadonlyArray<{ text: string }> }>;
  }>,
  text: string,
  occurrence = 0,
): { storyId: string; start: number; end: number } | null {
  const want = text.trim();
  let before = 0;
  for (const story of stories) {
    const range = paragraphRange(story.paragraphs, want, occurrence - before);
    if (range) return { storyId: story.storyId, ...range };
    for (const p of story.paragraphs)
      if (
        p.runs
          .map((r) => r.text)
          .join("")
          .trim() === want
      )
        before += 1;
  }
  return null;
}

/** How many earlier outline headings carry the same text — the occurrence
 *  index `paragraphRange` needs to tell repeated headings apart. */
export function headingOccurrence(
  entries: readonly OutlineEntry[],
  index: number,
): number {
  const target = entries[index];
  if (!target || target.kind !== "heading") return 0;
  let n = 0;
  for (let i = 0; i < index; i++) {
    const e = entries[i];
    if (e.kind === "heading" && e.text.trim() === target.text.trim()) n += 1;
  }
  return n;
}
