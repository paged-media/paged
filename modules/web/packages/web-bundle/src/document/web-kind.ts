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

// The web page as a document of its own (editor ADR 1266; web ADR 422): New,
// Open and Save of an application whose documents are HTML. The document is
// one web frame that runs through all of its pages, as the file reader of a
// host without an editor makes it (`web-file`'s file.rs); it is saved as a
// Paged project, and its HTML leaves as a file.

import type {
  BundleHost,
  DocumentFormat,
  DocumentKindContribution,
  ElementId,
  MutationInput,
  NewDocumentAnswers,
  NewDocumentForm,
  PageId,
} from "@paged-media/plugin-api";
import { defineMessages, formatFixed, t } from "@paged-media/strings";

import {
  DEFAULT_SOURCE,
  sourceFromHtmlFile,
  type WebFrameSource,
} from "../../../web-model/src";
import { discoverWebFrames } from "../auto-render";
import { WEB_FRAME_TYPE } from "../edit-context";
import type { WebEngine } from "../engine-loader";
import { webFrameInsertion } from "../insert";
import { hostHere } from "../open-document";
import { describeRefusal } from "../source-part";
import { fitPages, sheetOf } from "./page-fit";
import type { WebDocument } from "./web-document";
import { isWebProject } from "./web-project";

export const WEB_KIND_ID = "media.paged.web.documentKind.page";

const KIND = defineMessages("web.documentKind", {
  title: "Web document",
  project: "Paged project",
  html: "HTML page",
  newTitle: "New web document",
  width: "Width",
  height: "Height",
  margin: "Margin",
  a4: "A4",
  a4Landscape: "A4 landscape",
  a5: "A5",
  letter: "US Letter",
  noRoom: "The margins leave no room for text.",
  size: "Pages of {width} × {height} mm. The size stands in the CSS, where it can be changed.",
  notWeb:
    "it is a publication with other objects or more than one HTML source, not one web document. Open it in the full Paged editor.",
  unreadable: "it is damaged, or it is no Paged project",
  noSource: "the file holds no HTML source",
  notEntered: "its source could not be opened for editing",
  opening: "Open the HTML page",
  sanitized:
    "Scripts and other parts that would run were taken out: {removed}. A page never runs them here.",
});

export const webFormats = (): readonly DocumentFormat[] => [
  {
    id: "paged",
    label: t(KIND.project),
    extensions: [".paged"],
    mimeType: "application/x-paged+zip",
  },
  {
    id: "html",
    label: t(KIND.html),
    extensions: [".html", ".htm"],
    mimeType: "text/html",
    save: false,
    template: false,
  },
];

// ── what New asks ───────────────────────────────────────────────────

/** Sizes with a name in CSS, in millimetres. */
const SIZES = [
  ["a4", KIND.a4, "A4", 210, 297],
  ["a4Landscape", KIND.a4Landscape, "A4 landscape", 297, 210],
  ["a5", KIND.a5, "A5", 148, 210],
  ["letter", KIND.letter, "letter", 215.9, 279.4],
] as const;

const MARGIN_MM = 20;
/** The longest side a page can have. */
const MAX_MM = 5000;
/** What is left between the margins at least. */
const ROOM_MM = 10;

interface NewPage {
  width: number;
  height: number;
  margin: number;
}

const newPageOf = (answers: NewDocumentAnswers = {}): NewPage => {
  const number = (key: keyof NewPage, usual: number) => {
    const value = Number(answers[key] ?? NaN);
    return Number.isFinite(value) && value >= 0
      ? Math.min(Math.round(value * 10) / 10, MAX_MM)
      : usual;
  };
  return {
    width: number("width", 210) || 210,
    height: number("height", 297) || 297,
    margin: number("margin", MARGIN_MM),
  };
};

const hasRoom = ({ width, height, margin }: NewPage) =>
  Math.min(width, height) - 2 * margin >= ROOM_MM;

/** The CSS a new document begins with. */
export function starterCss(answers?: NewDocumentAnswers): string {
  const page = newPageOf(answers);
  const named = SIZES.find(
    ([, , , w, h]) => w === page.width && h === page.height,
  );
  const size = named?.[2] ?? `${page.width}mm ${page.height}mm`;
  const margin = hasRoom(page) ? page.margin : 0;
  return `@page {
  size: ${size};
  margin: ${margin}mm;
}

body {
  margin: 0;
  font-family: Inter, sans-serif;
  font-size: 11pt;
  line-height: 1.5;
}
`;
}

export function newWebForm(): NewDocumentForm {
  const side = {
    kind: "number",
    min: ROOM_MM,
    max: MAX_MM,
    decimals: 1,
    unit: "mm",
  } as const;
  return {
    title: t(KIND.newTitle),
    presets: SIZES.map(([id, label, , width, height]) => ({
      id,
      label: t(label),
      answers: { width, height },
    })),
    fields: [
      { ...side, id: "width", label: t(KIND.width), value: 210 },
      { ...side, id: "height", label: t(KIND.height), value: 297 },
      {
        ...side,
        id: "margin",
        label: t(KIND.margin),
        value: MARGIN_MM,
        min: 0,
      },
    ],
    check(answers) {
      const page = newPageOf(answers);
      if (!hasRoom(page)) return { problem: t(KIND.noRoom) };
      const mm = (value: number) => formatFixed(value, value % 1 ? 1 : 0);
      return {
        note: t(KIND.size, { width: mm(page.width), height: mm(page.height) }),
      };
    },
  };
}

// ── the kind ────────────────────────────────────────────────────────

const nameOf = (file: string) => file.replace(/\.[^.]+$/, "");

/** What the kind asks of the bundle it belongs to. */
export interface WebEditor {
  document: WebDocument;
  /** The name of the document's file, without its extension; "" before it
   *  has one. */
  file: { name: string };
  engine: () => Promise<WebEngine | null>;
}

function webKind(
  host: BundleHost,
  { document: web, file, engine }: WebEditor,
): DocumentKindContribution {
  /** Edit the source of the document that is on screen: that is what the
   *  document is, until another takes its place. */
  async function enter(): Promise<void> {
    const here = hostHere(host);
    const { found } = await discoverWebFrames(here);
    const frame = found[0]?.id;
    if (!frame) throw new Error(t(KIND.noSource));
    await here.selection.set([frame]);
    await web.begin(frame);
    if (
      !(await host.shell.enterEditContext(WEB_FRAME_TYPE, frame, {
        stays: true,
      }))
    )
      throw new Error(t(KIND.notEntered));
  }

  /** The pages `source` takes, with its frame on each. */
  async function make(source: WebFrameSource): Promise<void> {
    const sheet = sheetOf(source.css);
    const fill = async () => {
      const here = hostHere(host);
      const pages = await here.document.collection<{ selfId: PageId }>("pages");
      const insertion = await webFrameInsertion(here, {
        page: pages[0]!.selfId,
        bounds: sheet.frame,
        source,
      });
      if ("refused" in insertion) throw new Error(insertion.refused);
      const made = await here.document.mutate({
        op: "batch",
        args: insertion,
      } as MutationInput);
      if (!made.applied) throw new Error(describeRefusal(made.error));
      const laidOut = await engine();
      if (laidOut && made.createdId && made.appliedSeq !== undefined)
        await fitPages(
          here,
          laidOut,
          made.createdId as ElementId,
          source,
          made.appliedSeq,
        );
    };
    await web.replaced(() =>
      host.nativeDocument.create(
        { size: sheet.size, margin: sheet.margin },
        fill,
      ),
    );
    await enter();
  }

  async function project(bytes: Uint8Array): Promise<void> {
    if (!(await isWebProject(bytes))) throw new Error(t(KIND.notWeb));
    await web.replaced(async () => {
      try {
        await host.nativeDocument.open(bytes);
      } catch (err) {
        // The open document was kept (an abort), which is no failure.
        if (err instanceof Error && err.name === "AbortError") throw err;
        throw new Error(t(KIND.unreadable), { cause: err });
      }
    });
    await enter();
  }

  return {
    id: WEB_KIND_ID,
    title: t(KIND.title),
    formats: webFormats(),
    newForm: newWebForm,
    async newDocument(template, answers) {
      if (template) await project(template.bytes);
      else
        await make({ ...DEFAULT_SOURCE, html: "", css: starterCss(answers) });
      file.name = "";
    },
    async open({ name, bytes }) {
      if (/\.paged$/i.test(name)) {
        await project(bytes);
        file.name = nameOf(name);
        return;
      }
      const { source, removed } = sourceFromHtmlFile(
        new TextDecoder().decode(bytes),
      );
      await make(source);
      file.name = nameOf(name);
      if (removed.length > 0)
        host.notify({
          action: t(KIND.opening),
          outcome: "success",
          title: t(KIND.sanitized, { removed: removed.join(", ") }),
          prominent: true,
        });
    },
    savedAs(name) {
      file.name = nameOf(name);
    },
    adopted: enter,
    finishEdit: () => web.flush(),
    async serialize() {
      return { bytes: await host.documents.exportPaged(), losses: [] };
    },
  };
}

/** Offer the kind. `active`: this editor is an application of web pages. */
export function contributeWebKind(
  host: BundleHost,
  editor: WebEditor,
): { active: boolean; dispose(): void } {
  if (
    !host.supports("contribute.documentKind@1") ||
    !host.supports("document.createNative@1") ||
    !host.supports("shell.enterEditContext@1")
  )
    return { active: false, dispose() {} };
  return host.contribute.documentKind(webKind(host, editor));
}
