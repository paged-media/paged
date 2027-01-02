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

// The data template as a document of its own (editor ADR 1266, 1271; data ADR
// 574): New, Open and Save of an application whose documents are templates. It
// is saved as a Paged project, which keeps the pages, the bindings and the
// data. The pages made of it are no part of it.

import type {
  BundleHost,
  DocumentFormat,
  DocumentKindContribution,
  DocumentStartProps,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";
import type { ComponentType } from "react";

import {
  makeTemplate,
  TEMPLATES,
  templateWords,
  type TemplateId,
} from "./sample-templates";
import type { Studio } from "./studio";

export const TEMPLATE_KIND_ID = "media.paged.data.documentKind.template";

const M = defineMessages("data.templateKind", {
  title: "Data template",
  project: "Paged project",
  idml: "InDesign document (IDML)",
  newTitle: "New template",
  begin: "Begin with",
  unreadable: "it is damaged, or it is no Paged project or IDML document",
});

export const templateFormats = (): readonly DocumentFormat[] => [
  {
    id: "paged",
    label: t(M.project),
    extensions: [".paged"],
    mimeType: "application/x-paged+zip",
  },
  {
    id: "idml",
    label: t(M.idml),
    extensions: [".idml"],
    mimeType: "application/vnd.adobe.indesign-idml-package",
    save: false,
    template: false,
  },
];

const nameOf = (file: string) => file.replace(/\.[^.]+$/, "");

/** What the kind asks of the application. */
export interface TemplateEditor {
  studio: Pick<
    Studio,
    "opened" | "named" | "closed" | "settle" | "pdf" | "pagesName"
  >;
  /** What stands in the centre while no template is open. */
  start: ComponentType<DocumentStartProps>;
}

function templateKind(
  host: BundleHost,
  { studio, start }: TemplateEditor,
): DocumentKindContribution {
  async function open(bytes: Uint8Array, name = ""): Promise<void> {
    try {
      await host.nativeDocument.open(bytes);
    } catch (err) {
      // The open document was kept (an abort), which is no failure.
      if (err instanceof Error && err.name === "AbortError") throw err;
      throw new Error(t(M.unreadable), { cause: err });
    }
    await studio.opened(name);
  }
  return {
    id: TEMPLATE_KIND_ID,
    title: t(M.title),
    formats: templateFormats(),
    start,
    newForm: () => ({
      title: t(M.newTitle),
      fields: [
        {
          kind: "choice",
          id: "template",
          label: t(M.begin),
          value: TEMPLATES[0],
          options: TEMPLATES.map((id) => ({
            value: id,
            label: templateWords(id).name,
          })),
        },
      ],
      check: ({ template }) => ({
        note: templateWords(template as TemplateId).note,
      }),
    }),
    async newDocument(template, answers) {
      if (template) return open(template.bytes);
      const asked = TEMPLATES.find((id) => id === answers?.template);
      await makeTemplate(host, asked ?? "blank");
      await studio.opened("");
    },
    open: ({ name, bytes }) => open(bytes, nameOf(name)),
    savedAs: (name) => studio.named(nameOf(name)),
    adopted: () => studio.opened(""),
    finishEdit: () => studio.settle(),
    async serialize() {
      return { bytes: await host.documents.exportPaged(), losses: [] };
    },
    // What goes on paper are the pages made, not the template.
    async print() {
      const bytes = await studio.pdf();
      await host.shell.printPdf({
        suggestedName: `${studio.pagesName()}.pdf`,
        bytes,
      });
    },
    async close() {
      studio.closed();
    },
  };
}

/** Whether the host has the doors an application of templates needs. */
export const keepsTemplates = (host: BundleHost): boolean =>
  host.supports("contribute.documentKind@1") &&
  host.supports("document.createNative@1") &&
  host.supports("documents.copy@1");

/** Offer the kind. `active`: this editor is an application of templates. */
export const contributeTemplateKind = (
  host: BundleHost,
  editor: TemplateEditor,
): { active: boolean; dispose(): void } =>
  host.contribute.documentKind(templateKind(host, editor));
