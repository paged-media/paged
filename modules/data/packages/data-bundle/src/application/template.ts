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

// What the open template asks of the data: the pages with `<<field>>` in them
// and their fields, as the engine's merge reads them (a merge of no record
// reads the template and writes nothing).

import type { BundleHost, PageId } from "@paged-media/plugin-api";

import { mergeRecords } from "../merge";

export interface TemplateField {
  /** As it stands in the template, without the `@` of a picture. */
  name: string;
  picture: boolean;
}

export interface TemplatePage {
  id: string;
  /** Counted from 1. */
  number: number;
  fields: TemplateField[];
  /** How many records have room on one page. */
  perPage: number;
}

/** The template's first page, which stands for it. */
export interface FirstPage {
  id: PageId;
  sizePt: readonly [number, number];
}

/** Pages looked at: a template is a page or a few. */
const LOOK_AT = 60;

const PICTURE = /<<\s*@\s*([^>]+?)\s*>>/g;

/** What is read of the engine's template. */
interface Spec {
  spec?: {
    frames?: { content?: { kind?: string; text?: string; field?: string } }[];
  };
}

/** The pages that hold fields, in order, and the first page of all. */
export async function readTemplate(
  host: BundleHost,
): Promise<{ first: FirstPage | null; pages: TemplatePage[] }> {
  const pages = await host.document.collection<{
    selfId: PageId;
    sizePt: [number, number];
  }>("pages");
  const out: TemplatePage[] = [];
  for (const [at, page] of pages.slice(0, LOOK_AT).entries()) {
    const read = await mergeRecords(
      host,
      { fields: [], rows: [] },
      {
        template: "keep",
        recordsPerPage: { mode: "multiple" },
        mergeId: "application",
        pageId: page.selfId,
      },
    );
    if (!read.ok || !read.template || !read.plan) continue;
    const pictures = new Set<string>();
    for (const { content } of (read.template as Spec).spec?.frames ?? []) {
      if (content?.kind === "image" && content.field)
        pictures.add(content.field.replace(/^@/, ""));
      for (const [, name] of (content?.text ?? "").matchAll(PICTURE))
        pictures.add(name!);
    }
    const names = new Set(read.plan.fields.map((f) => f.replace(/^@/, "")));
    if (names.size === 0) continue;
    out.push({
      id: String(page.selfId),
      number: at + 1,
      fields: [...names].map((name) => ({
        name,
        picture: pictures.has(name),
      })),
      perPage: Math.max(1, read.plan.perPage),
    });
  }
  const [first] = pages;
  return {
    first: first ? { id: first.selfId, sizePt: first.sizePt } : null,
    pages: out,
  };
}
