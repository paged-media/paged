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

// Word's document structure in the `wordDocument` context (doc ADRs 611 /
// 612, editor ADR 301): breaks, notes, fields, cross-references, the table
// of contents, bookmarks and index entries, each ONE engine mutation (engine
// ADR 1022) at the caret; and the headers and footers of a Word document
// opened as the document, edited in place on the page (contract C6,
// extensions ADR 349): a double-click in a page's header or footer band
// enters its master's story, and the sub-context bar offers Different
// first page, Different odd & even, Link to previous and the page number,
// page count and date fields.

import {
  REFERENCE_INSERT_COMMANDS,
  insertReference,
  type ReferenceDoor,
  type ReferenceInsert,
} from "@paged-media/helpers";
import { refusalText } from "@paged-media/panel-kit";
import type {
  BundleHost,
  SectionHeaders,
  StoryBreak,
  SubContextHit,
  SubContextSpec,
  TextSelection,
} from "@paged-media/plugin-api";

/** The commands this module runs (ids under the Word command prefix). */
export const STRUCTURE_COMMANDS = [
  "pageBreak",
  "sectionNextPage",
  "sectionOddPage",
  "sectionEvenPage",
  "sectionContinuous",
  "footnote",
  "endnote",
  "updateFields",
  "toggleFieldCodes",
  "insertToc",
  "updateToc",
  "insertPageNumber",
  "insertPageCount",
  "insertDate",
  "editHeader",
  "editFooter",
  "closeHeaderFooter",
  "differentFirstPage",
  "differentOddEven",
  "linkToPrevious",
  "crossReference",
  "field",
  "bookmark",
  "indexEntry",
  "pageSetup",
] as const;

/** The References panel (`panels/references-panel.tsx`). */
export const REFERENCES_PANEL = "media.paged.doc.panel.references";
/** Doc ADR 614 — the Content control panel. */
export const CONTROL_PANEL = "media.paged.doc.panel.contentControl";
export type StructureCommandName = (typeof STRUCTURE_COMMANDS)[number];

/** The commands the header/footer bar shows (editor ADR 301). */
export const HEADER_BAR_COMMANDS: readonly StructureCommandName[] = [
  "differentFirstPage",
  "differentOddEven",
  "linkToPrevious",
  "insertPageNumber",
  "insertPageCount",
  "insertDate",
  "closeHeaderFooter",
];

type Outcome = { applied: boolean; error?: string };

async function mutate(host: BundleHost, m: unknown): Promise<Outcome> {
  const out = await host.document.mutate(m as never);
  return out.applied
    ? { applied: true }
    : { applied: false, error: refusalText(out.error) };
}

/** The caret or selection, in content (`insertText`) offsets. */
function caret(host: BundleHost): TextSelection | null {
  return host.text?.selection() ?? null;
}

/** Word's DATE field as Word for Mac inserts it from Insert ▸ Date. */
export const DATE_FIELD = 'DATE \\@ "MMMM d, yyyy"';

/** The host's clock as `updateFields` takes it (the engine reads none). */
export function now(): string {
  return new Date().toISOString();
}

/** Insert a Word field at the caret: the engine computes its result
 *  (engine ADR 1022 `insertField { word }`). */
export async function insertWordField(
  host: BundleHost,
  code: string,
): Promise<Outcome> {
  const sel = caret(host);
  if (!sel) return { applied: false, error: "no caret" };
  const out = await mutate(host, {
    op: "insertField",
    args: {
      storyId: sel.storyId,
      offset: 0,
      contentOffset: sel.start,
      field: { word: { code } },
    },
  });
  // A date shows its code until F9 gives it the clock: give it now.
  if (out.applied && /^\s*(DATE|TIME)\b/i.test(code)) {
    await mutate(host, {
      op: "updateFields",
      args: { storyId: sel.storyId, offset: null, now: now() },
    });
  }
  return out;
}

/** End the paragraph at the caret, the next one starting as `kind` says (a
 *  page, an odd or an even page, or straight on). */
async function breakAtCaret(
  host: BundleHost,
  kind: StoryBreak,
): Promise<Outcome> {
  const sel = caret(host);
  if (!sel) return { applied: false, error: "no caret" };
  const at = { storyId: sel.storyId, offset: sel.start };
  return mutate(host, { op: "insertBreak", args: { ...at, kind } });
}

/** The references door over `host.text` (a host without the editor's
 *  `paged.insert.*` typed commands runs the same insert through it). */
function referenceDoor(host: BundleHost): ReferenceDoor {
  return {
    selection: () => caret(host),
    characterRange: async () => (await host.text.characterRange()) ?? null,
    mutate: (m) => mutate(host, m),
  };
}

/** The typed command's arguments for an insert. */
function argsOf(r: ReferenceInsert): Record<string, unknown> {
  switch (r.kind) {
    case "footnote":
    case "endnote":
      return { text: r.text ?? "" };
    case "bookmark":
      return { name: r.name };
    case "crossReference":
      return { ...r.target, referTo: r.referTo ?? "text" };
    case "indexEntry":
      return { topic: [...r.topic] };
  }
}

/** A reference insert at the caret through the HOST's command
 *  (`paged.insert.*`, P2: one implementation, the editor's), or the same
 *  shared insert over `host.text` where the host has no such command. */
export async function insertReferenceAtCaret(
  host: BundleHost,
  r: ReferenceInsert,
): Promise<Outcome> {
  const id = REFERENCE_INSERT_COMMANDS[r.kind];
  if (typeof host.objects?.invoke !== "function")
    return insertReference(referenceDoor(host), r);
  try {
    await host.objects.invoke(id, argsOf(r));
    return { applied: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.startsWith("unknownCommand"))
      return { applied: false, error: message.replace(/^refused: /, "") };
  }
  return insertReference(referenceDoor(host), r);
}

/** A footnote or an endnote at the caret, with `text` (Word puts the caret
 *  in the new note; the engine's note is not a story the caret can enter,
 *  so its text comes from the References panel). */
export async function insertNote(
  host: BundleHost,
  endnote: boolean,
  text = "",
): Promise<Outcome> {
  return insertReferenceAtCaret(host, {
    kind: endnote ? "endnote" : "footnote",
    text,
  });
}

/** The heading styles of the document, level by level (Word's `heading
 *  1`… by name, as the lowering names them). */
export async function headingLevels(
  host: BundleHost,
  levels = 3,
): Promise<Array<{ style: string; level: number }>> {
  const styles = (await host.document.collection("paragraphStyles")) as Array<{
    selfId: string;
    name?: string;
  }>;
  const out: Array<{ style: string; level: number }> = [];
  for (let level = 1; level <= levels; level++) {
    const want = `heading ${level}`;
    const s = styles.find(
      (x) =>
        (x.name ?? "").toLowerCase() === want ||
        x.selfId.toLowerCase().endsWith(`heading${level}`),
    );
    if (s) out.push({ style: s.selfId, level });
  }
  return out;
}

/** Insert a table of contents at the caret from the heading styles (Word's
 *  References ▸ Table of Contents, `TOC \o "1-3"`). */
export async function insertToc(host: BundleHost): Promise<Outcome> {
  const sel = caret(host);
  if (!sel) return { applied: false, error: "no caret" };
  const levels = await headingLevels(host);
  if (levels.length === 0) {
    return { applied: false, error: "the document has no heading styles" };
  }
  return mutate(host, {
    op: "insertTableOfContents",
    args: {
      storyId: sel.storyId,
      offset: 0,
      contentOffset: sel.start,
      levels,
      title: "Contents",
    },
  });
}

/** A text destination (Word's bookmark) named `name` at the caret. */
export async function insertBookmark(
  host: BundleHost,
  name: string,
): Promise<Outcome> {
  return insertReferenceAtCaret(host, { kind: "bookmark", name });
}

/** A cross-reference at the caret to a bookmark, or to a paragraph (a
 *  heading) of a story. */
export async function insertCrossReference(
  host: BundleHost,
  target: { bookmark: string } | { storyId: string; paragraph: number },
  referTo: "text" | "pageNumber" | "aboveBelow" = "text",
): Promise<Outcome> {
  return insertReferenceAtCaret(host, {
    kind: "crossReference",
    target,
    referTo,
  });
}

/** An index entry (Word's Mark Entry) for `topic` at the caret. */
export async function insertIndexEntry(
  host: BundleHost,
  topic: string[],
): Promise<Outcome> {
  return insertReferenceAtCaret(host, { kind: "indexEntry", topic });
}

/** Whether the document shows field codes (`documentShowFieldCodes`). */
async function showingFieldCodes(host: BundleHost): Promise<boolean> {
  try {
    const v = (await host.objects.get("doc", "documentShowFieldCodes")) as {
      value?: unknown;
    } | null;
    return v?.value === true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------- headers, footers

/** The document's sections (stories that make pages as they grow) with the
 *  headers and footers each shows. */
async function sectionsOf(host: BundleHost): Promise<SectionHeaders[]> {
  const found = await host.document.lookup({ kind: "sectionHeaders" });
  return found.kind === "sectionHeaders" ? found.answer : [];
}

/** Which section a page belongs to: the last section whose story opens at
 *  or before it (its authored page, or the blank page put in front). */
export function sectionOfPage(
  sections: readonly Pick<SectionHeaders, "pageId">[],
  pageIds: readonly string[],
  pageId: string,
): number {
  const at = pageIds.indexOf(pageId);
  let k = 0;
  sections.forEach((s, i) => {
    const opens = pageIds.indexOf(s.pageId);
    if (opens >= 0 && opens <= at) k = i;
  });
  return k;
}

/** The header or footer band a page point falls in (Word: above the top
 *  margin, below the bottom margin). */
export function bandAt(
  margins: Pick<SectionHeaders, "marginTop" | "marginBottom">,
  heightPt: number,
  y: number,
): "header" | "footer" | null {
  if (y <= margins.marginTop) return "header";
  if (y >= heightPt - margins.marginBottom) return "footer";
  return null;
}

/** The label Word gives the band (`First Page Header -Section 2-`). */
export function bandLabel(
  kind: "header" | "footer",
  which: "first" | "even" | "odd" | "default",
  section: number,
): string {
  const what = kind === "header" ? "Header" : "Footer";
  const prefix =
    which === "first"
      ? "First Page "
      : which === "even"
        ? "Even Page "
        : which === "odd"
          ? "Odd Page "
          : "";
  return `${prefix}${what} -Section ${section + 1}-`;
}

/** Resolve a page double-click to the header or footer it lands in
 *  (editor ADR 301): the master the page shows, its frame in the band. */
export async function resolveHeaderFooter(
  host: BundleHost,
  hit: SubContextHit,
  commandIds: readonly string[],
): Promise<SubContextSpec | null> {
  const pages = (await host.document.collection("pages")) as Array<{
    selfId: string;
    sizePt?: [number, number];
    appliedMaster?: string | null;
  }>;
  const page = pages.find((p) => p.selfId === hit.pageId);
  const sections = await sectionsOf(host);
  const k = sectionOfPage(
    sections,
    pages.map((p) => p.selfId),
    hit.pageId,
  );
  const section = sections[k];
  if (!page || !section) return null;
  const kind = bandAt(section, page.sizePt?.[1] ?? 792, hit.pagePoint[1]);
  if (!kind) return null;
  const master = sections
    .flatMap((s) => [s.pages, s.firstPage, s.evenPages])
    .find((m) => m != null && m.masterId === page.appliedMaster);
  const frame = master?.[kind];
  if (!master || !frame) return null;
  const which =
    section.firstPage?.masterId === master.masterId
      ? "first"
      : section.evenPages?.masterId === master.masterId
        ? "even"
        : section.evenPages
          ? "odd"
          : "default";
  return {
    kind,
    pageId: page.selfId,
    storyId: frame.storyId,
    frameId: frame.frameId,
    masterId: master.masterId,
    bounds: frame.bounds,
    label: bandLabel(kind, which, k),
    commands: commandIds,
  };
}

/** Switch one of Word's three header and footer options for the section whose
 *  header or footer is open, else the first. */
async function toggleHeaders(
  host: BundleHost,
  option: "differentFirstPage" | "differentOddEven" | "linkToPrevious",
): Promise<Outcome> {
  const sections = await sectionsOf(host);
  const open = host.shell.subContext?.();
  const pages = await host.document.collection<{ selfId: string }>("pages");
  const ids = pages.map((p) => p.selfId);
  const section =
    sections[open ? sectionOfPage(sections, ids, open.pageId) : 0];
  if (!section) return { applied: false, error: "not a Word document" };
  const on = {
    differentFirstPage: section.firstPage !== null,
    differentOddEven: sections.some((s) => s.evenPages !== null),
    linkToPrevious: section.linkedToPrevious,
  }[option];
  return mutate(host, {
    op: "setSectionHeaders",
    args: { storyId: section.storyId, [option]: !on },
  });
}

/** Enter a header or footer of the page the viewport shows (Word's Insert
 *  ▸ Header ▸ Edit Header). */
async function editBand(
  host: BundleHost,
  kind: "header" | "footer",
  commandIds: readonly string[],
): Promise<Outcome> {
  const pageId = host.viewport?.activePage?.() ?? null;
  const pages = (await host.document.collection("pages")) as Array<{
    selfId: string;
    sizePt?: [number, number];
  }>;
  const page = pages.find((p) => p.selfId === pageId) ?? pages[0];
  if (!page) return { applied: false };
  const h = page.sizePt?.[1] ?? 792;
  const y = kind === "header" ? 1 : h - 1;
  const spec = await resolveHeaderFooter(
    host,
    { editContext: "wordDocument", pageId: page.selfId, pagePoint: [1, y] },
    commandIds,
  );
  if (!spec) return { applied: false, error: `the page has no ${kind}` };
  return { applied: host.shell.enterSubContext(spec) };
}

/** Run one structure command. */
export async function runStructureCommand(
  host: BundleHost,
  name: StructureCommandName,
  barCommandIds: readonly string[],
): Promise<Outcome> {
  switch (name) {
    case "pageBreak":
      return breakAtCaret(host, "page");
    case "sectionNextPage":
      return breakAtCaret(host, "page");
    case "sectionOddPage":
      return breakAtCaret(host, "oddPage");
    case "sectionEvenPage":
      return breakAtCaret(host, "evenPage");
    case "sectionContinuous":
      return breakAtCaret(host, "continuous");
    case "footnote":
      return insertNote(host, false);
    case "endnote":
      return insertNote(host, true);
    case "updateFields": {
      // F9: the fields of the story the caret is in, else every field.
      const sel = caret(host);
      return mutate(host, {
        op: "updateFields",
        args: { storyId: sel?.storyId ?? null, offset: null, now: now() },
      });
    }
    case "toggleFieldCodes": {
      const on = await showingFieldCodes(host);
      return mutate(host, {
        op: "set",
        args: {
          address: "doc",
          path: "documentShowFieldCodes",
          value: { type: "bool", value: !on },
        },
      });
    }
    case "insertToc":
      return insertToc(host);
    case "updateToc": {
      const sel = caret(host);
      if (!sel) return { applied: false, error: "no caret" };
      return mutate(host, {
        op: "updateTableOfContents",
        args: { storyId: sel.storyId },
      });
    }
    case "insertPageNumber":
      return insertWordField(host, "PAGE");
    case "insertPageCount":
      return insertWordField(host, "NUMPAGES");
    case "insertDate":
      return insertWordField(host, DATE_FIELD);
    case "editHeader":
      return editBand(host, "header", barCommandIds);
    case "editFooter":
      return editBand(host, "footer", barCommandIds);
    case "closeHeaderFooter":
      return { applied: host.shell.exitSubContext?.() ?? false };
    case "crossReference":
    case "field":
    case "bookmark":
    case "indexEntry":
    case "pageSetup":
      // Word's dialogs: sections of the References panel.
      host.shell.openPanel(REFERENCES_PANEL, { target: name });
      return { applied: true };
    case "differentFirstPage":
    case "differentOddEven":
    case "linkToPrevious":
      return toggleHeaders(host, name);
  }
}
