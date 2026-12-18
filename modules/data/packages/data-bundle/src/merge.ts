// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

import type {
  BundleHost,
  ElementId,
  Mutation,
  PageId,
  StoryContent,
} from "@paged-media/plugin-api";

import type { QueryResultRef } from "./result-ref";

/** `[top, left, bottom, right]`, page coordinates (pt). */
export type Bounds = [number, number, number, number];

export type RecordsPerPage =
  | { mode: "single" }
  | {
      mode: "multiple";
      arrange?: "rows" | "columns";
      rowSpacingPt?: number;
      columnSpacingPt?: number;
    };

/** The engine's plan (`data_lower::merge::MergePlan`), as its report carries
 *  it: the grid and where every record went. */
export interface MergePlan {
  rows: number;
  columns: number;
  perPage: number;
  pageCount: number;
  records: {
    record: number;
    page: number;
    row: number;
    column: number;
    frames: {
      template: number;
      bounds: Bounds;
      text?: string;
      image?: string;
    }[];
  }[];
  fields: string[];
  missingFields: string[];
  diagnostics: string[];
}

/** A record template as the engine read it (`paged_merge::MergeTemplate`):
 *  kept by the session and handed back for a merge over a consumed one. */
export type MergeTemplate = Record<string, unknown> & { pageId: string };

/** One template frame's measured font, as `text_overset_runs` reads it. */
export interface FrameMetrics {
  leadingPt: number;
  advances: Record<string, number>;
}

/** The font, size and leading of a text, for the overset measure. */
export interface FrameFont {
  family: string;
  style: string | null;
  sizePt: number;
  leadingPt: number;
}

/** One story-level property read off a text. */
export interface CopiedProperty {
  path: string;
  value: unknown;
}

/** The story properties the overset measure reads a font from. */
export const COPIED_TEXT_PATHS = [
  "appliedParagraphStyle",
  "appliedCharacterStyle",
  "characterFontFamily",
  "characterFontStyle",
  "characterFontSize",
  "characterLeading",
  "characterTracking",
  "characterFillColor",
  "paragraphJustification",
  "paragraphSpaceBefore",
  "paragraphSpaceAfter",
  "paragraphLeftIndent",
  "paragraphRightIndent",
  "paragraphFirstLineIndent",
] as const;

/** InDesign's default when a story says nothing: 12 pt, auto leading 120 %. */
const DEFAULT_SIZE_PT = 12;
const AUTO_LEADING = 1.2;

/** UTF-8 length — the host's text offsets are UTF-8 bytes of the runs plus one
 *  per paragraph boundary, which is exactly the byte length of the text with
 *  `\n` between paragraphs. */
export function textOffsetLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** A story's text in the planner's convention: runs joined, paragraphs (and
 *  forced line breaks, which arrive as `\n` inside runs) separated by `\n`. */
export function storyText(content: {
  paragraphs: { runs: { text: string }[] }[];
}): string {
  return content.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n");
}

/** Every element of one page, in z-order, from the scene tree. Pages are
 *  addressed by document order (the tree's page rows carry no id). */
export function pageElements(
  tree: readonly {
    kind: string;
    id?: ElementId | null;
    children?: readonly unknown[];
  }[],
  pageIndex: number,
): ElementId[] {
  let index = 0;
  const out: ElementId[] = [];
  type Node = {
    kind: string;
    id?: ElementId | null;
    children?: readonly Node[];
  };
  const walkItems = (nodes: readonly Node[]) => {
    for (const n of nodes) {
      if (n.id) out.push(n.id);
      else if (n.children) walkItems(n.children);
    }
  };
  const walk = (nodes: readonly Node[]): boolean => {
    for (const n of nodes) {
      if (n.kind === "Page") {
        if (index === pageIndex) {
          walkItems(n.children ?? []);
          return true;
        }
        index += 1;
      } else if (n.children && walk(n.children)) {
        return true;
      }
    }
    return false;
  };
  walk(tree as readonly Node[]);
  return out;
}

/** Apply an IDML item transform `[a b c d e f]` to bounds (axis-aligned). */
export function transformBounds(
  b: Bounds,
  t: number[] | null | undefined,
): Bounds {
  if (!t) return b;
  const [a, bb, c, d, e, f] = t;
  const pts = [
    [b[1], b[0]],
    [b[3], b[0]],
    [b[1], b[2]],
    [b[3], b[2]],
  ].map(([x, y]) => [a * x + c * y + e, bb * x + d * y + f]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
}

/** One row of the `pages` collection, as the template read uses it. */
export interface TemplatePageRow {
  selfId: string;
  index: number;
  sizePt: [number, number];
  marginTopPt: number;
  marginLeftPt: number;
  marginBottomPt: number;
  marginRightPt: number;
}

/** The story-level formatting of a template text frame (whole-story range;
 *  a property that varies inside the story reads as mixed and is skipped). */
async function copiedProperties(
  host: BundleHost,
  storyId: string | null,
  text: string,
): Promise<CopiedProperty[]> {
  if (!storyId) return [];
  const props = await host.document.elementProperties({
    kind: "storyRange",
    id: { story_id: storyId, start: 0, end: textOffsetLength(text) },
  } as ElementId);
  const entries = (props?.entries ?? []) as {
    path: string;
    value?: { value?: unknown } | null;
  }[];
  const out: CopiedProperty[] = [];
  for (const path of COPIED_TEXT_PATHS) {
    const e = entries.find((x) => x.path === path);
    const v = e?.value;
    if (!v || v.value === null || v.value === undefined || v.value === "")
      continue;
    out.push({ path, value: v });
  }
  return out;
}

/** A story's font, size and leading as the overset measure reads them
 *  (the whole story's formatting, as a template frame's is read; data ADR
 *  564 measures any placed text with it). */
export async function storyFont(
  host: BundleHost,
  storyId: string,
  text: string,
): Promise<FrameFont> {
  return fontOf(await copiedProperties(host, storyId, text));
}

/** A story's runs as the run-aware overset measure reads them (data ADR
 *  564): each run's text with the face it is set in (an index into
 *  `fonts`), its paragraphs ended by `\n`, the trailing breaks dropped. A
 *  run's face is the font, style and size it sets directly, the story's
 *  (`storyFont`) where it sets none; its leading is the story's where the
 *  story sets one, else auto (120 %) of the run's size. */
export async function storyFaces(
  host: BundleHost,
  storyId: string,
  text: string,
  content: StoryContent,
): Promise<{
  runs: { text: string; face: number }[];
  fonts: FrameFont[];
}> {
  const format = await copiedProperties(host, storyId, text);
  const base = fontOf(format);
  const fixedLeading = format.some(
    (f) =>
      f.path === "characterLeading" &&
      typeof (f.value as { value?: unknown }).value === "number",
  );
  // A run's size and face set by its character style, else its paragraph's
  // style (not on the run itself), as the object model reads the style.
  const styleFace = new Map<
    string,
    { sizePt?: number; family?: string; style?: string }
  >();
  const faceOfStyle = async (
    family: "character" | "paragraph",
    name: string | null | undefined,
  ) => {
    if (!name) return {};
    // A run names its style by the style's id (`CharacterStyle/<id>`), which
    // is the rest of the style's address.
    const key = `${family}/${name}`;
    const known = styleFace.get(key);
    if (known) return known;
    const read: { sizePt?: number; family?: string; style?: string } = {};
    const objects = (
      host as {
        objects?: {
          get(a: string, p: string): Promise<unknown>;
        };
      }
    ).objects;
    if (objects) {
      const get = async (path: string) => {
        try {
          return (
            (await objects.get(`style:${key}`, path)) as {
              value?: unknown;
            }
          )?.value;
        } catch {
          return undefined;
        }
      };
      const size = await get("characterFontSize");
      if (typeof size === "number" && size > 0) read.sizePt = size;
      const fam = await get("characterFontFamily");
      if (typeof fam === "string" && fam !== "") read.family = fam;
      const sty = await get("characterFontStyle");
      if (typeof sty === "string" && sty !== "") read.style = sty;
    }
    styleFace.set(key, read);
    return read;
  };
  const fonts: FrameFont[] = [];
  const faceOf = new Map<string, number>();
  const runs: { text: string; face: number }[] = [];
  const last = content.paragraphs.length - 1;
  for (const [i, p] of content.paragraphs.entries()) {
    let face = runs.length > 0 ? runs[runs.length - 1]!.face : 0;
    const para = await faceOfStyle("paragraph", p.paragraphStyle);
    for (const r of p.runs) {
      const char = await faceOfStyle("character", r.characterStyle);
      const sizePt =
        typeof r.pointSize === "number" && r.pointSize > 0
          ? r.pointSize
          : (char.sizePt ?? para.sizePt ?? base.sizePt);
      const font = {
        family: r.font ?? char.family ?? para.family ?? base.family,
        style: r.fontStyle ?? char.style ?? para.style ?? base.style,
        sizePt,
        leadingPt: fixedLeading ? base.leadingPt : sizePt * AUTO_LEADING,
      };
      const key = JSON.stringify(font);
      let at = faceOf.get(key);
      if (at === undefined) {
        at = fonts.length;
        fonts.push(font);
        faceOf.set(key, at);
      }
      face = at;
      const t = r.text.replace(/[\r\u2028\u2029]/g, "\n");
      if (t !== "") runs.push({ text: t, face });
    }
    if (i < last) runs.push({ text: "\n", face });
  }
  if (fonts.length === 0) fonts.push(base);
  // The trailing breaks hold no line the story needs.
  while (runs.length > 0) {
    const r = runs[runs.length - 1]!;
    const kept = r.text.replace(/\n+$/, "");
    if (kept !== "") {
      r.text = kept;
      break;
    }
    runs.pop();
  }
  return { runs, fonts };
}

function fontOf(format: CopiedProperty[]): FrameFont {
  const get = (p: string) =>
    (format.find((f) => f.path === p)?.value as { value?: unknown } | undefined)
      ?.value;
  const size =
    typeof get("characterFontSize") === "number"
      ? (get("characterFontSize") as number)
      : DEFAULT_SIZE_PT;
  const leading =
    typeof get("characterLeading") === "number"
      ? (get("characterLeading") as number)
      : size * AUTO_LEADING;
  const family =
    typeof get("characterFontFamily") === "string"
      ? (get("characterFontFamily") as string)
      : "";
  const style =
    typeof get("characterFontStyle") === "string"
      ? (get("characterFontStyle") as string)
      : null;
  return { family, style, sizePt: size, leadingPt: leading };
}

/** Every template frame's words measured at its font. Where the host serves
 *  the batch in one round trip (D-27, `text.measureStrings@1`) one host call
 *  per distinct face and size; otherwise one `measureString` per word. */
export async function measureWords(
  host: BundleHost,
  template: { frames: readonly { font: FrameFont }[] },
  words: readonly (readonly string[] | undefined)[],
): Promise<FrameMetrics[]> {
  if (host.supports("text.measureStrings@1")) {
    // Group the words by face + size: one call per group.
    const groups = new Map<string, { font: FrameFont; words: Set<string> }>();
    template.frames.forEach((f, i) => {
      const key = JSON.stringify([f.font.family, f.font.style, f.font.sizePt]);
      const g = groups.get(key) ?? { font: f.font, words: new Set<string>() };
      for (const w of words[i] ?? []) g.words.add(w);
      groups.set(key, g);
    });
    const advance = new Map<string, Map<string, number>>();
    for (const [key, g] of groups) {
      const list = [...g.words];
      const measured =
        list.length > 0
          ? await host.text.measureStrings(
              g.font.family,
              g.font.style,
              list,
              g.font.sizePt,
            )
          : [];
      advance.set(
        key,
        new Map(list.map((w, k) => [w, measured[k]?.advance ?? 0])),
      );
    }
    return template.frames.map((f, i) => {
      const byWord = advance.get(
        JSON.stringify([f.font.family, f.font.style, f.font.sizePt]),
      )!;
      const advances: Record<string, number> = {};
      for (const w of words[i] ?? []) advances[w] = byWord.get(w) ?? 0;
      return { leadingPt: f.font.leadingPt, advances };
    });
  }
  const metrics: FrameMetrics[] = [];
  for (let i = 0; i < template.frames.length; i++) {
    const font = template.frames[i].font;
    const advances: Record<string, number> = {};
    for (const w of words[i] ?? []) {
      advances[w] = (
        await host.text.measureString(font.family, font.style, w, font.sizePt)
      ).advance;
    }
    metrics.push({ leadingPt: font.leadingPt, advances });
  }
  return metrics;
}

// ── the merge (the engine's) ────────────────────────────────────────────────

export interface MergeOptions {
  /** `consume`: the template page holds the first output page and its merge
   *  frames are removed (InDesign's merged document). `keep`: the template
   *  stays as it is and the output goes on new pages after it. */
  template: "consume" | "keep";
  recordsPerPage: RecordsPerPage;
  removeBlankLines?: boolean;
  /** The template page (default: the first page). */
  pageId?: string;
  /** Image placeholders beyond the document's own: frame id → field. */
  imageFields?: Record<string, string>;
  /** Resolves a relative image reference (Data Merge reads it relative to
   *  the data source). Absolute paths and URIs pass through. */
  imageBase?: string;
  /** IDML fitting of image fields (default `Proportionally`). */
  fit?: string;
  /** The id every merged element is labelled with, so a re-merge finds and
   *  replaces them (`relower.ts`). */
  mergeId: string;
  /** The session query the records come from, named in each label so the
   *  Data panel can mark and find a record's frames (editor ADR 291). */
  dataQuery?: string;
  /** Data ADR 572: each record's key, by its row in the records, and the
   *  revision they are of; each merged frame's label names its record's key
   *  (an engine without keyed labels writes the labels without them). */
  keys?: readonly string[];
  revision?: number;
  /** Mutations that clear a previous run of this merge (`relower.ts`); they
   *  ride the merge's batch, so a re-merge is no extra undo step. */
  clear?: Mutation[];
  /** The template an earlier merge consumed: the engine merges through it
   *  when the page no longer holds one. */
  storedTemplate?: MergeTemplate | null;
}

export interface MergedFrameResult {
  element: ElementId;
  storyId: string | null;
  overset: boolean;
}

export interface MergeResult {
  ok: boolean;
  plan: MergePlan | null;
  /** The output pages, in plan order. */
  pages: PageId[];
  records: { record: number; page: number; frames: MergedFrameResult[] }[];
  /** Records with an overset text frame. */
  overset: number[];
  /** Undo steps the merge took. */
  mutateCalls: number;
  diagnostics: string[];
  /** The template the engine merged through (the session keeps it). */
  template?: MergeTemplate | null;
  /** Data ADR 572: the records merged (the session's reference to them);
   *  a record's key is `ref.keys[record]`. */
  ref?: QueryResultRef;
}

/** The engine's report (`paged_merge::MergeReport`). */
interface EngineReport {
  ok: boolean;
  pages: string[];
  records: {
    record: number;
    number: number;
    page: number;
    frames: {
      template: number;
      element: ElementId;
      storyId: string | null;
      overset: boolean;
    }[];
  }[];
  overset: number[];
  undoSteps: number;
  plan: MergePlan | null;
  template: MergeTemplate | null;
  diagnostics: string[];
}

function failed(diagnostics: string[]): MergeResult {
  return {
    ok: false,
    plan: null,
    pages: [],
    records: [],
    overset: [],
    mutateCalls: 0,
    diagnostics,
  };
}

/** The engine's merge options (`DataMergeOptions`) for these. */
function engineOptions(opts: MergeOptions): Record<string, unknown> {
  const per = opts.recordsPerPage;
  return {
    template: opts.template,
    recordsPerPage: per.mode,
    ...(per.mode === "multiple"
      ? {
          arrange: per.arrange ?? "rows",
          rowSpacing: per.rowSpacingPt ?? 0,
          columnSpacing: per.columnSpacingPt ?? 0,
        }
      : {}),
    removeBlankLines: opts.removeBlankLines ?? false,
    ...(opts.pageId ? { page: opts.pageId } : {}),
    ...(opts.imageFields ? { imageFields: opts.imageFields } : {}),
    ...(opts.imageBase ? { imageBase: opts.imageBase } : {}),
    ...(opts.fit ? { fit: opts.fit } : {}),
    label: {
      merge: opts.mergeId,
      ...(opts.dataQuery ? { query: opts.dataQuery } : {}),
      ...(opts.keys?.length ? { keys: [...opts.keys] } : {}),
      ...(opts.revision !== undefined ? { revision: opts.revision } : {}),
    },
    ...(opts.clear?.length ? { clear: opts.clear } : {}),
    ...(opts.storedTemplate ? { storedTemplate: opts.storedTemplate } : {}),
  };
}

/** The active document of paged's object model, or why there is none. */
async function activeDocument(host: BundleHost) {
  const model = (host as { model?: BundleHost["model"] }).model;
  if (!model) return null;
  return model.activeDocument();
}

/**
 * Merge `records` (a paged.data record set: the query's result as
 * delivered, data-js's `merge_records`) into the active document through the
 * template on its page: the engine's merge, one undo step.
 */
export async function mergeRecords(
  host: BundleHost,
  records: unknown,
  opts: MergeOptions,
): Promise<MergeResult> {
  let doc;
  try {
    doc = await activeDocument(host);
  } catch (e) {
    return failed([`merge: ${errorText(e)}`]);
  }
  if (!doc) return failed(["merge: no document to merge into"]);
  let report: EngineReport;
  const notes: string[] = [];
  try {
    report = (await doc.dataMerge(
      { records },
      engineOptions(opts),
    )) as EngineReport;
  } catch (e) {
    // An engine built before keyed labels refuses the keys (data ADR 572):
    // merge without them, and say so.
    if (!/unknown field `(keys|revision)`/.test(errorText(e)))
      return failed([`merge: ${errorText(e)}`]);
    notes.push(
      "merge: this engine labels merged frames without their records' keys",
    );
    try {
      report = (await doc.dataMerge(
        { records },
        engineOptions({ ...opts, keys: undefined, revision: undefined }),
      )) as EngineReport;
    } catch (again) {
      return failed([`merge: ${errorText(again)}`]);
    }
  }
  return {
    ok: report.ok,
    plan: report.plan,
    pages: report.pages as PageId[],
    records: report.records.map((r) => ({
      record: r.record,
      page: r.page,
      frames: r.frames.map((f) => ({
        element: f.element,
        storyId: f.storyId ?? null,
        overset: f.overset,
      })),
    })),
    overset: report.overset,
    mutateCalls: report.undoSteps,
    diagnostics: [
      ...notes,
      ...report.diagnostics.map((d) =>
        d.startsWith("merge:") ? d : `merge: ${d}`,
      ),
    ],
    template: report.template,
  };
}

/** Whether the page holds a record template the engine can merge through:
 *  a merge of no record reads it and writes nothing. */
export async function probeTemplate(
  host: BundleHost,
  opts: Pick<MergeOptions, "pageId" | "imageFields">,
): Promise<{ ok: boolean; diagnostics: string[] }> {
  const r = await mergeRecords(
    host,
    { fields: [], rows: [] },
    {
      template: "keep",
      recordsPerPage: { mode: "single" },
      mergeId: "probe",
      ...opts,
    },
  );
  return {
    ok: r.ok && r.template !== null && r.template !== undefined,
    diagnostics: r.diagnostics.filter((d) => !d.includes("no records")),
  };
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  try {
    return typeof e === "string" ? e : JSON.stringify(e);
  } catch {
    return String(e);
  }
}
