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
// The paged.slide OBJECT MODEL (plugin-sdk ADR 323): a deck's slides,
// layouts, placeholders and the deck itself as addressable objects with
// typed schemas, so a data binding, a Boa script, the Node CLI and a panel
// field set "slide 3's notes" or "the title placeholder's text" the same way.
//
//   plugin:media.paged.slide/deck/deck
//   plugin:media.paged.slide/slide/<pageId>          a slide IS a core page
//   plugin:media.paged.slide/layout/<masterId>       a layout IS a master spread
//   plugin:media.paged.slide/placeholder/<frameId>   a placeholder IS a frame
//
// What an object is, says and takes is the Rust model's (`slide-model`,
// slide ADR 729), which reads the labels the importer writes (ADR 703,
// object-model design §7): one `x-paged:media.paged.slide` label on the
// document, on each page and on each placeholder's frame, `{"v": 1, "data":
// {…}}`. Every write is core-backed (`ObjectWrite.kind = "mutations"`), one
// batch for all kinds, so a write is one undo step. This file registers the
// kinds and the commands that belong to no panel.

import type {
  Address,
  BundleHost,
  ObjectKindContribution,
  ObjectModelHandle,
  ObjectValue,
  PropertySchema,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import { labelKey, ModelRefusal } from "@paged-media/helpers";
import { formatAddress, parseAddress } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import type { CommentsLift } from "./comments-model.js";
import type { ImportReport } from "./engine.js";
import { lossLines } from "./losses.js";
import { COMMENTS, MODEL } from "./messages.js";
import type { DeckModel } from "./model.js";
import { slideTemplateFields } from "./template-fields.js";
import { modelled, typed } from "./typed.js";

import deckRows from "../schema/deck.json" with { type: "json" };
import layoutRows from "../schema/layout.json" with { type: "json" };
import placeholderRows from "../schema/placeholder.json" with { type: "json" };
import slideRows from "../schema/slide.json" with { type: "json" };
import importPptxArgs from "../schema/import-pptx.args.json" with { type: "json" };
import importPptxResult from "../schema/import-pptx.result.json" with { type: "json" };
import newSlideArgs from "../schema/new-slide.args.json" with { type: "json" };
import newSlideResult from "../schema/new-slide.result.json" with { type: "json" };
import duplicateSlideArgs from "../schema/duplicate-slide.args.json" with { type: "json" };
import duplicateSlideResult from "../schema/duplicate-slide.result.json" with { type: "json" };
import exportPptxArgs from "../schema/export-pptx.args.json" with { type: "json" };
import exportPptxResult from "../schema/export-pptx.result.json" with { type: "json" };
import addCommentArgs from "../schema/add-comment.args.json" with { type: "json" };
import addCommentResult from "../schema/add-comment.result.json" with { type: "json" };
import replyCommentArgs from "../schema/reply-comment.args.json" with { type: "json" };
import replyCommentResult from "../schema/reply-comment.result.json" with { type: "json" };
import resolveCommentArgs from "../schema/resolve-comment.args.json" with { type: "json" };
import deleteCommentArgs from "../schema/delete-comment.args.json" with { type: "json" };
import emptyStruct from "../schema/empty.json" with { type: "json" };
import insertShapeArgs from "../schema/insert-shape.args.json" with { type: "json" };
import insertShapeResult from "../schema/insert-shape.result.json" with { type: "json" };

export const PLUGIN_ID = "media.paged.slide";
/** The label key every slide label is written under (the host derives the
 *  same key for `document.setMetadata`). */
export const LABEL_KEY = labelKey(PLUGIN_ID);
export const NEW_SLIDE_COMMAND = "media.paged.slide.newSlide";
export const IMPORT_PPTX_COMMAND = "media.paged.slide.importPptx";
export const DUPLICATE_SLIDE_COMMAND = "media.paged.slide.duplicateSlide";
export const EXPORT_PPTX_COMMAND = "media.paged.slide.exportPptx";
/** The typed twins of the palette's New comment, Previous slide and Next
 *  slide (same ids, ADR 323), and the comment verbs the panel uses. */
export const ADD_COMMENT_COMMAND = "media.paged.slide.command.addComment";
export const REPLY_COMMENT_COMMAND = "media.paged.slide.command.replyComment";
export const RESOLVE_COMMENT_COMMAND =
  "media.paged.slide.command.resolveComment";
export const DELETE_COMMENT_COMMAND = "media.paged.slide.command.deleteComment";
export const PREVIOUS_SLIDE_COMMAND = "media.paged.slide.command.previousSlide";
export const NEXT_SLIDE_COMMAND = "media.paged.slide.command.nextSlide";
export const INSERT_SHAPE_COMMAND = "media.paged.slide.insertShape";

export const SLIDE_SCHEMA = slideRows as unknown as readonly PropertySchema[];
export const LAYOUT_SCHEMA = layoutRows as unknown as readonly PropertySchema[];
export const PLACEHOLDER_SCHEMA =
  placeholderRows as unknown as readonly PropertySchema[];
export const DECK_SCHEMA = deckRows as unknown as readonly PropertySchema[];

const SLIDE_KIND = "slide";
const DECK_KIND = "deck";

const own = (objectKind: string, id: string): Address =>
  formatAddress({ kind: "plugin", plugin: PLUGIN_ID, objectKind, id });

export const slideAddress = (pageId: string): Address =>
  own(SLIDE_KIND, pageId);
export const DECK_ADDRESS: Address = own(DECK_KIND, "deck");

// ------------------------------------------------------------ contribution

export interface SlideObjectModelOptions {
  model: DeckModel;
  /** Open a deck (the importer's path); the typed import command calls it. */
  openDeck(name: string, bytes: Uint8Array): Promise<ImportReport | null>;
  /** The deck as a .pptx (the exporter's path); the typed export command
   *  calls it. Null when the document was not opened from a deck. */
  exportDeck(): Promise<{
    bytes: Uint8Array;
    fileName: string;
    diagnostics: string[];
    notExported: string[];
  } | null>;
  /** An older deck's comments on their way into the document. */
  comments: CommentsLift;
  /** Go one slide back or on from the active one; answers the page gone
   *  to, or null when there is none (or no viewport). */
  step(by: -1 | 1): Promise<string | null>;
  /** More typed commands to register with the model: the slide show's
   *  twins of its palette commands (show/contribute.ts). */
  extraCommands: readonly TypedCommandContribution[];
  /** The output's typed commands (output/commands.ts, slide ADR 720),
   *  registered after Insert ▸ Shapes, in the manifest's order. */
  outputCommands: readonly TypedCommandContribution[];
}

/** Register the slide object model on `host`. Headless: no DOM, no edit
 *  context. */
export function contributeSlideObjectModel(
  host: BundleHost,
  options: SlideObjectModelOptions,
): ObjectModelHandle | null {
  if (!host.supports("contribute.objectModel@1")) return null;
  const { model, comments } = options;

  /** The object kind `kind`, whose object is hosted by the core object
   *  `hostOf` makes of its id. */
  const kind = (
    name: string,
    title: string,
    schema: readonly PropertySchema[],
    hostOf: (id: string) => Address,
    more: Partial<ObjectKindContribution> = {},
  ): ObjectKindContribution => {
    const idOf = (address: Address) => {
      const a = parseAddress(address);
      const mine = a?.kind === "plugin" && a.plugin === PLUGIN_ID;
      return mine && a.objectKind === name ? a.id : null;
    };
    return {
      kind: name,
      title,
      schema,
      ...more,
      hostOf: (address) => {
        const id = idOf(address);
        return id === null ? null : hostOf(id);
      },
      async list(query) {
        const ids = await model.list(name, query.within ?? null);
        const all = ids.map((id) => own(name, id));
        return query.limit ? all.slice(0, query.limit) : all;
      },
      async get(address, path): Promise<ObjectValue> {
        try {
          return await model.get(name, idOf(address) ?? "", path);
        } catch (e) {
          if (!(e instanceof ModelRefusal)) throw e;
          const { code, reason } = e;
          return { kind: "refused", code, reason };
        }
      },
    };
  };
  const page = (id: string) => formatAddress({ kind: "page", id });
  const master = (id: string) => formatAddress({ kind: "master", id });
  const frame = (id: string) => formatAddress({ kind: "frame", id });
  const kinds = [
    kind(DECK_KIND, t(MODEL.kindDeck), DECK_SCHEMA, () => "doc"),
    // A slide IS its page: its label lives there, and `page:#2 > slide`
    // selects through it.
    kind(SLIDE_KIND, t(MODEL.kindSlide), SLIDE_SCHEMA, page),
    kind("layout", t(MODEL.kindLayout), LAYOUT_SCHEMA, master),
    kind("placeholder", t(MODEL.kindPlaceholder), PLACEHOLDER_SCHEMA, frame, {
      content: { kind: "text" },
    }),
  ];

  /** A comment command: an older deck's comments are in the document
   *  first, and a new one is written under the name the last one was. */
  const comment = (
    id: string,
    title: string,
    args: unknown,
    result: unknown,
  ): TypedCommandContribution =>
    typed(id, title, args, result, async (a: { author?: string }) => {
      await comments.ready();
      const author =
        a.author?.trim() || comments.authorName() || t(COMMENTS.defaultAuthor);
      const command = id.slice(id.lastIndexOf(".") + 1);
      return model.run(command, { ...a, author });
    });

  const step = (id: string, title: string, by: -1 | 1) =>
    typed(id, title, emptyStruct, emptyStruct, async () => {
      if ((await options.step(by)) === null)
        throw new Error("failed: there is no slide to go to");
      return {};
    });

  return host.contribute.objectModel({
    kinds,
    commands: [
      modelled(
        model,
        NEW_SLIDE_COMMAND,
        t(MODEL.newSlide),
        newSlideArgs,
        newSlideResult,
      ),
      typed(
        IMPORT_PPTX_COMMAND,
        t(MODEL.importPptx),
        importPptxArgs,
        importPptxResult,
        async (args: { bytes: Uint8Array; name: string }) => {
          const report = await options.openDeck(args.name, args.bytes);
          if (!report)
            throw new Error("failed: this host cannot open a document");
          return {
            slides: report.slides.map((s) => slideAddress(s.pageId)),
            fonts: report.fonts,
            diagnostics: lossLines(report.diagnostics),
          };
        },
      ),
      modelled(
        model,
        DUPLICATE_SLIDE_COMMAND,
        t(MODEL.duplicateSlide),
        duplicateSlideArgs,
        duplicateSlideResult,
      ),
      typed(
        EXPORT_PPTX_COMMAND,
        t(MODEL.exportPptx),
        exportPptxArgs,
        exportPptxResult,
        async () => {
          const out = await options.exportDeck();
          if (!out)
            throw new Error(
              "failed: this document was not opened from a PowerPoint deck, so it cannot be exported as one",
            );
          return out;
        },
      ),
      comment(
        ADD_COMMENT_COMMAND,
        t(MODEL.addComment),
        addCommentArgs,
        addCommentResult,
      ),
      comment(
        REPLY_COMMENT_COMMAND,
        t(MODEL.replyComment),
        replyCommentArgs,
        replyCommentResult,
      ),
      comment(
        RESOLVE_COMMENT_COMMAND,
        t(MODEL.resolveComment),
        resolveCommentArgs,
        emptyStruct,
      ),
      comment(
        DELETE_COMMENT_COMMAND,
        t(MODEL.deleteComment),
        deleteCommentArgs,
        emptyStruct,
      ),
      step(PREVIOUS_SLIDE_COMMAND, t(MODEL.previousSlide), -1),
      step(NEXT_SLIDE_COMMAND, t(MODEL.nextSlide), 1),
      ...options.extraCommands,
      modelled(
        model,
        INSERT_SHAPE_COMMAND,
        t(MODEL.insertShape),
        insertShapeArgs,
        insertShapeResult,
      ),
      ...options.outputCommands,
    ],
    // Editor plan G3a: a placeholder's text, whether a slide is shown.
    templateFields: slideTemplateFields(host),
    async batch(ops) {
      try {
        const mutations = await model.plan(
          ops.filter((op) => op.op !== "invoke"),
        );
        return { kind: "mutations", mutations };
      } catch (e) {
        if (!(e instanceof ModelRefusal)) throw e;
        return { kind: "rejected", reason: e.reason };
      }
    },
  });
}
