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

// paged.doc's TEMPLATE FIELD KINDS (editor plan G3a, extensions ADR 335): the
// parts of a placed Word document a template can open to a filler.
//
//   media.paged.doc.blockText   a paragraph's text      { anchor, frame? }
//   media.paged.doc.mergeField  a mail-merge value      { name, frame? }
//   media.paged.doc.listItems   a list's items (a table) { anchor, frame? }
//
// An anchor names a paragraph the way an author thinks of it, and survives
// edits that move blocks: `{ bookmark: "intro" }` (a Word bookmark that
// starts in it), `{ style: "Heading1", occurrence?: 0 }` (the n-th paragraph
// in a style, by style id or name, 0-based, in document order),
// `{ heading: 2, occurrence?: 0 }` (the n-th heading of that level: a
// paragraph in Word's "heading n" style or one based on its name), or
// `{ block: 3 }` (the lowered block index). A table cell's paragraph is
// named by a bookmark or a style like any other, or as
// `{ block, cell, paragraph }` (the table block, the cell's index in its
// lowered cells, the paragraph in the cell). The document is the one placed on the field's item, or on
// `frame` when the definition names another.
//
// Every read and write goes through the object model (`block.text`,
// `block.listItems`, `mergeField.value`), so a write is one undo step that
// changes the .docx, the native text and the frame's label together, and
// the engine checks it against the session's role: the native story's text
// needs `text.edit` on the frame (the kinds' grant), the label the
// `document.metadata` every module field has.

import type {
  BundleHost,
  ObjectsSurface,
  TemplateFieldKindContribution,
  TemplateFieldRef,
  TemplateFieldWrite,
} from "@paged-media/plugin-api";
import { documentStays, policyRefusal } from "@paged-media/helpers";
import { t, type Params } from "@paged-media/strings";

import { TEMPLATE } from "./messages.js";
import { PLUGIN_ID, type WordModel } from "./model.js";

export const BLOCK_TEXT_KIND = `${PLUGIN_ID}.blockText`;
export const MERGE_FIELD_KIND = `${PLUGIN_ID}.mergeField`;
export const LIST_ITEMS_KIND = `${PLUGIN_ID}.listItems`;

/** How a definition names a paragraph. */
export type DocAnchor =
  | { bookmark: string }
  | { style: string; occurrence?: number }
  | { heading: number; occurrence?: number }
  | { block: number; cell?: number; paragraph?: number };

type Ctx = { objects: ObjectsSurface };

/** A refused value or definition, in a sentence a form shows. */
class Problem extends Error {}

/** Why an anchor names no paragraph: the model's words for it (`doc-model`,
 *  `anchors.rs`) are this file's messages. */
interface Unanchored {
  problem:
    | "noDocument"
    | "partsMissing"
    | "noBookmark"
    | "occurrence"
    | "noParagraph"
    | "headingLevel"
    | "noHeading"
    | "noBlock"
    | "noCell"
    | "noAnchor";
  about: Params;
}

const ok: TemplateFieldWrite = { ok: true };
const refuse = (problem: string): TemplateFieldWrite => ({
  ok: false,
  problem,
});

function record(def: unknown): Record<string, unknown> {
  return typeof def === "object" && def !== null && !Array.isArray(def)
    ? (def as Record<string, unknown>)
    : {};
}

/** The frame the field's document is placed on. */
function frameOf(field: TemplateFieldRef): string {
  const frame = record(field.def)["frame"];
  return typeof frame === "string" && frame !== "" ? frame : field.targetId;
}

/** The paragraph an anchor names in the Word document on `frame`, or why it
 *  names none. */
const anchored = (model: WordModel, frame: string, anchor: unknown) =>
  model.run<{ block: string } | Unanchored>("anchored", { frame, anchor });

const problemOf = ({ problem, about }: Unanchored) =>
  new Problem(t(TEMPLATE[problem], about));

/** The block address a definition's anchor names. */
async function anchoredBlock(
  model: WordModel,
  field: TemplateFieldRef,
): Promise<string> {
  const { anchor } = record(field.def);
  const found = await anchored(model, frameOf(field), anchor);
  if ("problem" in found) throw problemOf(found);
  return found.block;
}

/** A value read off an object, or null. */
async function readValue(
  ctx: Ctx,
  address: string,
  path: string,
): Promise<unknown> {
  const v = await ctx.objects.get(address, path);
  return v.kind === "value" ? v.value : null;
}

/** A refusal the engine's policy made, as a sentence. */
function deniedSentence(d: { permission: string; target: string }): string {
  return d.target === "the document"
    ? t(TEMPLATE.deniedDocument, { permission: d.permission })
    : t(TEMPLATE.deniedTarget, { permission: d.permission, target: d.target });
}

/** A write's outcome as the form's answer: a refusal of the template's
 *  policy is read from the engine's typed refusal in the result. */
function answer(out: {
  applied: boolean;
  reason?: string;
  outcome?: unknown;
}): TemplateFieldWrite {
  if (out.applied) return ok;
  const denied = policyRefusal(out);
  return refuse(
    denied
      ? deniedSentence(denied)
      : sentence(out.reason ?? t(TEMPLATE.refused)),
  );
}

/** The engine's and the planner's reasons are clauses; a form shows a
 *  sentence. */
function sentence(reason: string): string {
  const s = reason.trim();
  const capital = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

/** A read that answers null for a definition that names nothing. */
async function tolerant<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof Problem) return null;
    throw err;
  }
}

/** A write that answers a refused definition as a problem. `unchanged`
 *  refuses the write when another document came on screen since: the field
 *  was looked up in the one before. */
async function guarded(
  host: BundleHost,
  write: (unchanged: () => void) => Promise<TemplateFieldWrite>,
): Promise<TemplateFieldWrite> {
  const stays = documentStays(host);
  try {
    return await write(() => {
      if (!stays()) throw new Problem(sentence(t(TEMPLATE.refused)));
    });
  } catch (err) {
    if (err instanceof Problem) return refuse(err.message);
    throw err;
  }
}

function oneLine(value: unknown, what: string): string {
  if (typeof value !== "string")
    throw new Problem(t(TEMPLATE.mustBeText, { what }));
  if (/[\r\n]/.test(value))
    throw new Problem(t(TEMPLATE.oneParagraph, { what }));
  return value;
}

export function docTemplateFields(
  host: BundleHost,
  model: WordModel,
): TemplateFieldKindContribution[] {
  const blockText: TemplateFieldKindContribution<string> = {
    kind: BLOCK_TEXT_KIND,
    title: t(TEMPLATE.blockTextTitle),
    control: { kind: "text" },
    grants: ["text.edit"],
    read: (ctx, field) =>
      tolerant(async () => {
        const v = await readValue(
          ctx,
          await anchoredBlock(model, field),
          "text",
        );
        return typeof v === "string" ? v : null;
      }),
    write: (ctx, field, value) =>
      guarded(host, async (unchanged) => {
        const text = oneLine(value, t(TEMPLATE.paragraphText));
        const block = await anchoredBlock(model, field);
        if ((await readValue(ctx, block, "kind")) !== "paragraph")
          throw new Problem(t(TEMPLATE.anchorIsTable));
        unchanged();
        return answer(await ctx.objects.set(block, "text", text));
      }),
  };

  /** The writable merge fields of the frame's document named `name`. */
  async function mergeFields(
    ctx: Ctx,
    field: TemplateFieldRef,
  ): Promise<string[]> {
    const name = record(field.def)["name"];
    if (typeof name !== "string" || name === "")
      throw new Problem(t(TEMPLATE.noMergeFieldName));
    const frame = frameOf(field);
    const kind = `plugin:${PLUGIN_ID}/mergeField`;
    const all = await ctx.objects.query(
      `${kind}[name=${JSON.stringify(name)}]`,
    );
    const mine = all.filter((a) => a.startsWith(`${kind}/${frame}/`));
    if (mine.length > 0) return mine;
    const document = await anchored(model, frame, null);
    if ("problem" in document && document.problem !== "noAnchor")
      throw problemOf(document);
    throw new Problem(t(TEMPLATE.noMergeField, { name }));
  }

  const mergeField: TemplateFieldKindContribution<string> = {
    kind: MERGE_FIELD_KIND,
    title: t(TEMPLATE.mergeFieldTitle),
    control: { kind: "text" },
    grants: ["text.edit"],
    read: (ctx, field) =>
      tolerant(async () => {
        const [first] = await mergeFields(ctx, field);
        const v = await readValue(ctx, first!, "value");
        return typeof v === "string" ? v : null;
      }),
    write: (ctx, field, value) =>
      guarded(host, async (unchanged) => {
        const text = oneLine(value, t(TEMPLATE.mergeFieldValue));
        const all = await mergeFields(ctx, field);
        const writable: string[] = [];
        for (const a of all)
          if ((await readValue(ctx, a, "writable")) === true) writable.push(a);
        if (writable.length === 0)
          throw new Problem(t(TEMPLATE.mergeFieldUnwritable));
        unchanged();
        // Every use of the name takes the value, as a Word merge does: one
        // batch, one undo step.
        return answer(
          await ctx.objects.batch(
            writable.map((address) => ({
              op: "set" as const,
              address,
              path: "value",
              value: text,
            })),
            { label: t(TEMPLATE.fillMergeField) },
          ),
        );
      }),
  };

  const listItems: TemplateFieldKindContribution<string[][]> = {
    kind: LIST_ITEMS_KIND,
    title: t(TEMPLATE.listItemsTitle),
    control: {
      kind: "table",
      columns: [{ name: "text", title: t(TEMPLATE.itemColumn) }],
    },
    grants: ["text.edit"],
    read: (ctx, field) =>
      tolerant(async () => {
        const v = await readValue(
          ctx,
          await anchoredBlock(model, field),
          "listItems",
        );
        return Array.isArray(v) ? v.map((t) => [String(t)]) : null;
      }),
    write: (ctx, field, value) =>
      guarded(host, async (unchanged) => {
        if (
          !Array.isArray(value) ||
          value.some((row) => !Array.isArray(row) || typeof row[0] !== "string")
        )
          throw new Problem(t(TEMPLATE.rowsOfText));
        const items = value.map((row, i) =>
          oneLine(row[0], t(TEMPLATE.item, { n: i + 1 })),
        );
        if (items.length === 0) throw new Problem(t(TEMPLATE.keepOne));
        const block = await anchoredBlock(model, field);
        if ((await readValue(ctx, block, "listItems")) === null)
          throw new Problem(t(TEMPLATE.notListItem));
        unchanged();
        return answer(await ctx.objects.set(block, "listItems", items));
      }),
  };

  return [
    blockText,
    mergeField,
    listItems,
  ] as unknown as TemplateFieldKindContribution[];
}
