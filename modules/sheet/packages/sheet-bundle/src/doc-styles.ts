// Sheet ADR 524 — the document's styles for a workbook's Excel named
// styles. The ENGINE folds the mapping into every resolved cell style (page,
// grid and charts alike); this module is the host side of it: reading the
// document's style lists, the default mapping by name, what the workbook
// names that the document no longer has, and the document styles "Create
// document styles from workbook" mints. Pure functions over plain data,
// plus the one host read.

import type { BundleHost, Mutation } from "@paged-media/plugin-api";

import type { LoweredStyle } from "../../sheet-host-model/src";
import type { KnownIds, PageDoor } from "./page-doors";
import type {
  DocReferences,
  DocStyleMap,
  DocStyleTarget,
  NamedStyleUsage,
} from "./engine-docstyles";

/** One document style: its id and the name the style panels show. */
export interface DocStyleRow {
  id: string;
  name: string;
}

/** The document's paragraph, character and cell styles and swatch ids. */
export interface DocumentStyleLists {
  paragraph: DocStyleRow[];
  character: DocStyleRow[];
  cell: DocStyleRow[];
  swatches: string[];
}

/** The IDML styles un-styled story text falls back to, in order: the basic
 *  paragraph style, else the root "no paragraph style". */
export const BASIC_PARAGRAPH_STYLE_IDS = [
  "ParagraphStyle/$ID/NormalParagraphStyle",
  "ParagraphStyle/$ID/[No paragraph style]",
] as const;

/** Read the document's style lists (null when the read failed — then
 *  nothing is pre-filled, minted or reported missing). */
export async function readDocumentStyleLists(
  host: BundleHost,
): Promise<DocumentStyleLists | null> {
  try {
    type Row = { selfId: string; name?: string };
    const rows = (r: readonly Row[]) =>
      r.map((x) => ({ id: x.selfId, name: x.name || x.selfId }));
    const [p, c, cell, sw] = await Promise.all([
      host.document.collection<Row>("paragraphStyles"),
      host.document.collection<Row>("characterStyles"),
      host.document.collection<Row>("cellStyles"),
      host.document.collection<Row>("swatches"),
    ]);
    return {
      paragraph: rows(p),
      character: rows(c),
      cell: rows(cell),
      swatches: sw.map((s) => s.selfId),
    };
  } catch (err) {
    host.log.warn("document styles: style read failed", err);
    return null;
  }
}

/** Every style id the document has (what the engine may name). */
export function availableStyleIds(lists: DocumentStyleLists): string[] {
  return [
    ...lists.paragraph.map((s) => s.id),
    ...lists.character.map((s) => s.id),
    ...lists.cell.map((s) => s.id),
  ];
}

/** A style's name for matching: case, `$ID/` and brackets ignored. */
const nameKey = (name: string) =>
  name
    .replace(/^.*\$ID\//, "")
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase();

/** The document's basic paragraph style id, if it has one. */
export function basicParagraphStyle(
  lists: DocumentStyleLists,
): string | undefined {
  const ids = new Set(lists.paragraph.map((s) => s.id));
  return BASIC_PARAGRAPH_STYLE_IDS.find((id) => ids.has(id));
}

/** One reference the document can no longer resolve. */
export interface MissingReference {
  kind: "paragraph" | "character" | "cell" | "swatch";
  id: string;
  /** Cells naming it directly (0 = only the mapping table does). */
  cells: number;
}

/** What the workbook names that the document does not have. The cells
 *  keep showing the workbook's concrete values for them. */
export function missingDocReferences(
  refs: DocReferences,
  lists: DocumentStyleLists,
): MissingReference[] {
  const out: MissingReference[] = [];
  const scan = (
    kind: MissingReference["kind"],
    named: Record<string, number>,
    have: readonly string[],
  ) => {
    const set = new Set(have);
    for (const [id, cells] of Object.entries(named))
      if (!set.has(id)) out.push({ kind, id, cells });
  };
  scan(
    "paragraph",
    refs.paraStyles,
    lists.paragraph.map((s) => s.id),
  );
  scan(
    "character",
    refs.charStyles,
    lists.character.map((s) => s.id),
  );
  scan(
    "cell",
    refs.cellStyles,
    lists.cell.map((s) => s.id),
  );
  scan("swatch", refs.swatches, lists.swatches);
  return out;
}

/** The ops "Create document styles from workbook" applies and the entries
 *  it maps: one paragraph style per Excel named style the cells use that
 *  has no entry, carrying the style's face, size, bold / italic and colour
 *  (a document swatch, minted when the document lacks it), based on the
 *  basic paragraph style. A name the document already uses is mapped to,
 *  never minted twice. */
export function createDocStylesPlan(
  page: PageDoor,
  usage: readonly NamedStyleUsage[],
  map: DocStyleMap,
  lists: DocumentStyleLists,
  known: KnownIds,
): { ops: Mutation[]; entries: Record<string, DocStyleTarget> } {
  const mapped = new Set(Object.keys(map.entries).map((k) => k.toLowerCase()));
  const ids = new Set(lists.paragraph.map((p) => p.id));
  const basic = basicParagraphStyle(lists);
  const ops: Mutation[] = [];
  const entries: Record<string, DocStyleTarget> = {};
  const made: { styleId: string; style: LoweredStyle }[] = [];
  for (const u of usage) {
    if (u.cells === 0 || mapped.has(u.name.toLowerCase())) continue;
    const existing = lists.paragraph.find(
      (p) => nameKey(p.name) === nameKey(u.name),
    );
    if (existing) {
      entries[u.name] = { para: existing.id };
      continue;
    }
    let id = `ParagraphStyle/${u.name}`;
    for (let n = 2; ids.has(id); n++) id = `ParagraphStyle/${u.name} ${n}`;
    ids.add(id);
    ops.push({
      op: "createParagraphStyle",
      args: { selfId: id, name: u.name, ...(basic ? { basedOn: basic } : {}) },
    });
    made.push({
      styleId: id,
      style: {
        key: 0,
        bold: u.bold,
        italic: u.italic,
        fontName: u.fontName ?? null,
        fontSizePt: u.fontSize ?? null,
        textRgb: u.color ?? null,
        borderTop: false,
        borderRight: false,
        borderBottom: false,
        borderLeft: false,
      },
    });
    entries[u.name] = { para: id };
  }
  // The colours the new styles name, minted first, those the document lacks.
  // Its swatches unread, none is, and the styles keep the default colour.
  const colors = made.flatMap(({ style }) => style.textRgb ?? []);
  const mints = page("swatches", { facet: "cellText", colors, known }).ops;
  const props = page("textProps", { styles: made.map((m) => m.style) });
  made.forEach(({ styleId }, i) => {
    for (const { path, value } of props[i]!) {
      if (path === "characterFillColor" && !known.colors) continue;
      ops.push({
        op: "setStyleProperty",
        args: { collection: "paragraph", styleId, path, value },
      });
    }
  });
  return { ops: [...mints, ...ops], entries };
}
