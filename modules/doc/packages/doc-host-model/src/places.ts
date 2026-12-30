// Where the engine put each block of a Word document (docx-skeleton builds
// the pages): the story, the native paragraph or table, and in a cell its
// text. The object model addresses a document in lowered coordinates and
// writes it through these. Pure.

import type {
  LoweredBlock,
  LoweredDoc,
  LoweredParagraph,
  LoweredTable,
} from "./lowered.js";

/**
 * How a story's native tables stand among its paragraphs.
 *
 * - `"own"` — each native table is a paragraph of its own
 *   that holds only the table, between the paragraphs of the Word blocks
 *   around it, as Word and InDesign have it.
 * - `"joined"` — documents opened before 2026-10-25: the text after a table
 *   continued in the table's paragraph (which the engine sets after that
 *   text), and a table took an empty paragraph before it. Object-model
 *   writes still address them this way.
 */
export type TableLayout = "own" | "joined";

/** ADR 029 — the story's blocks split per native STORY, in order: one group per run of consecutive sections sharing a
 *  `story` (a continuous section Word keeps on the same page joins the story
 *  before it), cut at each story's first section's `firstBlock` (blocks map
 *  1:1 to Word body blocks). Index k is the document's k-th story.
 *  A section without `story` is its own story; a lowering without `sections`
 *  is one story holding every block. */
export function sectionBlocks(ir: LoweredDoc): LoweredBlock[][] {
  const blocks = ir.story.blocks;
  const sections =
    ir.sections && ir.sections.length > 0 ? ir.sections : [ir.section];
  const starts: number[] = [];
  sections.forEach((s, k) => {
    const joins =
      k > 0 && s.story !== undefined && s.story === sections[k - 1].story;
    if (!joins) starts.push(s.firstBlock ?? 0);
  });
  return starts.map((start, k) =>
    blocks.slice(start, k + 1 < starts.length ? starts[k + 1] : blocks.length),
  );
}

/** Where each block of one story's blocks is: the index of the
 *  native paragraph a paragraph block starts in, and for a native table the
 *  index of the paragraph that holds it and its ordinal among the story's
 *  tables. `null` for a table set as text (its `flow`). Pure.
 *
 *  In the `"own"` layout every block starts the
 *  paragraph after the previous block's last one (the first takes the fresh
 *  story's paragraph 0), and a page/column break segment starts another.
 *
 *  The `"joined"` layout repeats how documents were built before: a text
 *  step's first paragraph joined the story's last paragraph (a table's
 *  host), and `insertTable` set the table in the last paragraph when that was
 *  empty, else in a new one at the story's end. */
export function nativePlaces(
  blocks: readonly LoweredBlock[],
  layout: TableLayout = "own",
): Array<{ paragraph: number; table?: number } | null> {
  if (layout === "own") {
    const own: Array<{ paragraph: number; table?: number } | null> = [];
    let end = -1;
    let ordinal = 0;
    const placeOwn = (p: LoweredParagraph) => {
      const at = end + 1;
      end = at + (p.segments?.length ?? 0);
      return at;
    };
    for (const b of blocks) {
      if (b.kind === "paragraph") own.push({ paragraph: placeOwn(b) });
      else if (b.flow && b.flow.length > 0) {
        for (const p of b.flow) placeOwn(p);
        own.push(null);
      } else {
        end += 1;
        own.push({ paragraph: end, table: ordinal });
        ordinal += 1;
      }
    }
    return own;
  }
  const out: Array<{ paragraph: number; table?: number } | null> = [];
  let last = 0;
  let lastEmpty = true;
  let joins = true;
  let tables = 0;
  const empty = (p: LoweredParagraph) =>
    p.runs.every((r) => r.text === "") && (p.images ?? []).length === 0;
  const place = (p: LoweredParagraph) => {
    const at = joins ? last : last + 1;
    joins = false;
    last = at + (p.segments?.length ?? 0);
    lastEmpty = empty(p);
    return at;
  };
  for (const b of blocks) {
    if (b.kind === "paragraph") {
      out.push({ paragraph: place(b) });
    } else if (b.flow && b.flow.length > 0) {
      for (const p of b.flow) place(p);
      out.push(null);
    } else {
      if (!lastEmpty) last += 1;
      lastEmpty = false;
      joins = true;
      out.push({ paragraph: last, table: tables });
      tables += 1;
    }
  }
  return out;
}

/** The story group (index in {@link sectionBlocks} order) a block is in,
 *  with the block's index inside it. */
function groupOf(
  ir: LoweredDoc,
  block: number,
): { story: number; group: LoweredBlock[]; index: number } | null {
  const groups = sectionBlocks(ir);
  let first = 0;
  for (let story = 0; story < groups.length; story++) {
    const group = groups[story];
    if (block < first + group.length)
      return { story, group, index: block - first };
    first += group.length;
  }
  return null;
}

/** Where a body paragraph sits in the native story it is in: the
 *  story's index in {@link sectionBlocks} order, the index of the NATIVE
 *  paragraph its Word paragraph became ({@link nativePlaces}), and the text
 *  it must still read for the location to hold. Pure. `null` for a block
 *  that is not a body paragraph, or a paragraph a page/column break split
 *  (it spans several native paragraphs). */
export function bodyParagraphLocation(
  ir: LoweredDoc,
  block: number,
  layout: TableLayout = "own",
): { story: number; paragraph: number; paragraphText: string } | null {
  const target = ir.story.blocks[block];
  if (!target || target.kind !== "paragraph") return null;
  if ((target.segments ?? []).length > 0) return null;
  const g = groupOf(ir, block);
  const place = g ? nativePlaces(g.group, layout)[g.index] : null;
  if (!g || !place) return null;
  return {
    story: g.story,
    paragraph: place.paragraph,
    paragraphText: target.runs.map((r) => r.text).join(""),
  };
}

/** Where a table block is: its story (in {@link sectionBlocks}
 *  order), its ordinal among the native tables of that story (the order the
 *  engine lists them in) and how many native tables the story holds. Pure.
 *  `null` for a block that is not a table, or a table set as text. */
export function tableLocation(
  ir: LoweredDoc,
  block: number,
): { story: number; table: number; tables: number } | null {
  const target = ir.story.blocks[block];
  if (!target || target.kind !== "table") return null;
  const g = groupOf(ir, block);
  if (!g) return null;
  const places = nativePlaces(g.group);
  const place = places[g.index];
  if (!place || place.table === undefined) return null;
  const tables = places.filter((p) => p?.table !== undefined).length;
  return { story: g.story, table: place.table, tables };
}

/** Where a run of a table cell's paragraph sits in the cell it is
 *  into: the table ({@link tableLocation}), the native cell (its row and
 *  column), the cell's text as the engine wrote it (its paragraphs joined by
 *  `\n`) and the run's text and the cell text before it. Pure. `null` for
 *  a cell, paragraph or run the table does not have. The caller turns
 *  `prefix` / `text` into the engine's cell-local text-op offsets and checks
 *  `cellText` against the live cell first. */
export function cellRunLocation(
  ir: LoweredDoc,
  block: number,
  cell: number,
  para: number,
  run: number,
): {
  story: number;
  table: number;
  tables: number;
  row: number;
  col: number;
  cellText: string;
  prefix: string;
  text: string;
} | null {
  const at = tableLocation(ir, block);
  const target = ir.story.blocks[block];
  if (!at || target?.kind !== "table") return null;
  const c = target.cells[cell];
  const p = c?.paragraphs[para];
  if (!c || !p || run < 0 || run >= p.runs.length) return null;
  const texts = c.paragraphs.map((x) => x.runs.map((r) => r.text).join(""));
  return {
    ...at,
    row: c.row,
    col: c.col,
    cellText: texts.join("\n"),
    prefix:
      texts
        .slice(0, para)
        .map((t) => `${t}\n`)
        .join("") +
      p.runs
        .slice(0, run)
        .map((r) => r.text)
        .join(""),
    text: p.runs[run]!.text,
  };
}

/** Where a body run sits in the native story it is in
 *  ({@link bodyParagraphLocation}), with the run's text and the text before
 *  it in the paragraph. Pure. `null` for a block that is not a body
 *  paragraph, a run it does not have, or a paragraph a page/column break
 *  split (its runs span several native paragraphs). The caller turns
 *  `prefix` / `text` into the engine's text-op offsets against the LIVE
 *  story and checks `paragraphText` first, so a paragraph edited on the
 *  canvas since is refused rather than written over. */
export function bodyRunLocation(
  ir: LoweredDoc,
  block: number,
  run: number,
  layout: TableLayout = "own",
): {
  story: number;
  paragraph: number;
  paragraphText: string;
  prefix: string;
  text: string;
} | null {
  const target = ir.story.blocks[block];
  if (
    !target ||
    target.kind !== "paragraph" ||
    run < 0 ||
    run >= target.runs.length
  )
    return null;
  const at = bodyParagraphLocation(ir, block, layout);
  if (!at) return null;
  const texts = target.runs.map((r) => r.text);
  return {
    ...at,
    prefix: texts.slice(0, run).join(""),
    text: texts[run]!,
  };
}

/** A native table as the canvas holds it now: its id, the story it is in
 *  (index in {@link sectionBlocks} order), its ordinal among that story's
 *  tables, its shape and its cells' text (paragraphs joined by `\n`) keyed
 *  `"row,col"` — a cell that could not be read is absent. */
export interface LiveTable {
  id: string;
  story: number;
  ordinal: number;
  rows: number;
  cols: number;
  cells: Readonly<Record<string, string>>;
}

/** The text the engine wrote into each cell of a lowered table, keyed
 *  `"row,col"` (its paragraphs joined by `\n`, as the engine reads a cell). */
export function nativeCellTexts(table: LoweredTable): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of table.cells)
    out[`${c.row},${c.col}`] = c.paragraphs
      .map((p) => p.runs.map((r) => r.text).join(""))
      .join("\n");
  return out;
}

/**
 * Which native table each native table block became, found again
 * on a canvas whose stories may have changed since it was opened (paragraphs
 * and tables added, moved or deleted, cells edited). Pure.
 *
 * A table and a live table can pair only when their shapes (rows, columns)
 * agree. Pairs are taken by signature first — how many non-empty cells
 * still read as the engine wrote them, most first; then the same story, then
 * the nearest ordinal — so a table survives being moved and its neighbours
 * being deleted. A table every cell of which was edited pairs by its place
 * instead: with the first free live table of its shape between the live
 * tables its matched neighbours (in document order) became. A table with no
 * pair is absent from the answer: it truly cannot be found.
 */
export function matchTables(
  ir: LoweredDoc,
  live: readonly LiveTable[],
): Map<number, string> {
  const native: Array<{
    block: number;
    story: number;
    ordinal: number;
    table: LoweredTable;
    texts: Record<string, string>;
  }> = [];
  ir.story.blocks.forEach((b, block) => {
    if (b.kind !== "table") return;
    const at = tableLocation(ir, block);
    if (!at) return;
    native.push({
      block,
      story: at.story,
      ordinal: at.table,
      table: b,
      texts: nativeCellTexts(b),
    });
  });
  const fits = (p: (typeof native)[number], l: LiveTable) =>
    p.table.cols === l.cols && p.table.rows === l.rows;
  const score = (p: (typeof native)[number], l: LiveTable) =>
    Object.entries(p.texts).filter(([k, t]) => t !== "" && l.cells[k] === t)
      .length;

  const out = new Map<number, string>();
  const taken = new Set<string>();
  // Pour index → the live table it pairs with.
  const pairOf = new Map<number, LiveTable>();
  const candidates: Array<{ p: number; l: LiveTable; score: number }> = [];
  native.forEach((p, i) => {
    for (const l of live) {
      if (!fits(p, l)) continue;
      const s = score(p, l);
      if (s > 0) candidates.push({ p: i, l, score: s });
    }
  });
  candidates.sort((a, b) => {
    const pa = native[a.p]!;
    const pb = native[b.p]!;
    return (
      b.score - a.score ||
      Number(a.l.story !== pa.story) - Number(b.l.story !== pb.story) ||
      Math.abs(a.l.ordinal - pa.ordinal) - Math.abs(b.l.ordinal - pb.ordinal) ||
      a.p - b.p
    );
  });
  for (const c of candidates) {
    if (pairOf.has(c.p) || taken.has(c.l.id)) continue;
    pairOf.set(c.p, c.l);
    taken.add(c.l.id);
  }
  // By place: between the live tables of the matched neighbours.
  native.forEach((p, i) => {
    if (pairOf.has(i)) return;
    let lo = -1;
    let hi = Infinity;
    native.forEach((q, j) => {
      const l = pairOf.get(j);
      if (!l || q.story !== p.story || l.story !== p.story) return;
      if (q.ordinal < p.ordinal) lo = Math.max(lo, l.ordinal);
      else if (q.ordinal > p.ordinal) hi = Math.min(hi, l.ordinal);
    });
    const l = live
      .filter(
        (x) =>
          x.story === p.story &&
          !taken.has(x.id) &&
          fits(p, x) &&
          x.ordinal > lo &&
          x.ordinal < hi,
      )
      .sort((a, b) => a.ordinal - b.ordinal)[0];
    if (!l) return;
    pairOf.set(i, l);
    taken.add(l.id);
  });
  for (const [i, l] of pairOf) out.set(native[i]!.block, l.id);
  return out;
}
