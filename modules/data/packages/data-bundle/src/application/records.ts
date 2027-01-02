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

// The records of an application's template (data ADR 574): one query over its
// source, named `records`, which also says which column fills a field of
// another name (`SELECT *, "name" AS "title" FROM products`). So the choice is
// saved with the template's data and holds wherever the template is merged: in
// the full editor and by `paged data` too.

/** The query the application defines. */
export const RECORDS = "records";

/** The column that fills each field whose name no column has. */
export type FilledFrom = Readonly<Record<string, string>>;

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function recordsSql(source: string, filled: FilledFrom = {}): string {
  const named = Object.entries(filled).map(
    ([field, column]) => `${quoted(column)} AS ${quoted(field)}`,
  );
  return `SELECT ${["*", ...named].join(", ")} FROM ${source}`;
}

const NAME = '"(?:[^"]|"")+"';
const WHOLE = new RegExp(
  `^\\s*SELECT\\s+\\*((?:\\s*,\\s*${NAME}\\s+AS\\s+${NAME})*)\\s+FROM\\s+"?([A-Za-z0-9_]+)"?\\s*;?\\s*$`,
  "i",
);
const ONE = new RegExp(`(${NAME})\\s+AS\\s+(${NAME})`, "gi");

const bare = (name: string) => name.slice(1, -1).replaceAll('""', '"');

/** What such a query says; null for any other query, which is its author's. */
export function readRecordsSql(
  sql: string,
): { source: string; filled: Record<string, string> } | null {
  const whole = WHOLE.exec(sql);
  if (!whole) return null;
  const filled: Record<string, string> = {};
  for (const [, column, field] of whole[1]!.matchAll(ONE))
    filled[bare(field!)] = bare(column!);
  return { source: whole[2]!, filled };
}

const nameOf = (name: string) => name.replace(/^@/, "");

/** Whether `column` fills the field `field` by its name, as a merge reads it:
 *  letter case and the `@` of a picture do not count. */
export const fills = (column: string, field: string): boolean =>
  nameOf(column).toLowerCase() === nameOf(field).toLowerCase();

const loose = (name: string) =>
  nameOf(name)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** Which columns fill `fields` of other names: those chosen that are still
 *  there, and for the rest a column of the same name written another way
 *  (`<<unitPrice>>`, `unit price`). */
export function matchFields(
  fields: readonly string[],
  columns: readonly string[],
  chosen: FilledFrom = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, column] of Object.entries(chosen))
    if (columns.includes(column) && !columns.some((c) => fills(c, field)))
      out[field] = column;
  for (const field of fields) {
    if (field in out || columns.some((c) => fills(c, field))) continue;
    const like = columns.filter((c) => loose(c) === loose(field));
    if (like.length === 1) out[nameOf(field)] = like[0]!;
  }
  return out;
}

/** The column that fills `field` now, or null. */
export function columnOf(
  field: string,
  columns: readonly string[],
  filled: FilledFrom,
): string | null {
  return (
    columns.find((c) => fills(c, field)) ??
    Object.entries(filled).find(([name]) => fills(name, field))?.[1] ??
    null
  );
}
