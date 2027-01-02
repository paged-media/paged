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

// paged.doc's OBJECT MODEL (ADR 323): a placed Word document, its blocks,
// runs and mail-merge fields, addressable through `host.objects` by scripts,
// the Node CLI, data bindings and schema-driven fields.
//
//   plugin:media.paged.doc/docxDocument/<frame>
//   plugin:media.paged.doc/block/<frame>/b<i>              paragraph or table
//   plugin:media.paged.doc/block/<frame>/b<i>/c<k>/p<m>    a table cell's
//                                                          paragraph (listed
//                                                          within its table)
//   plugin:media.paged.doc/block/<frame>/b<i>/i<k>         an inline picture
//   plugin:media.paged.doc/run/<frame>/b<i>/r<j>           a body run
//   plugin:media.paged.doc/run/<frame>/b<i>/c<k>/p<m>/r<j> a table-cell run
//   plugin:media.paged.doc/mergeField/<frame>/b<i>/f<o>    the o-th MERGEFIELD
//                                                          of a paragraph
//
// What an object is, says and takes is the Rust model's (`doc-model`, doc ADR
// 632), as is every command that needs no caret. This file registers the
// kinds and the commands with the host; the ones that act on the selection or
// open something run the Word chrome's own.

import { ModelRefusal } from "@paged-media/helpers/module-model";
import type {
  Address,
  BundleHost,
  ObjectKindContribution,
  ObjectModelContribution,
  ObjectModelHandle,
  PropertySchema,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import { formatAddress } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import manifestJson from "../manifest.json" with { type: "json" };
import type { WordFile } from "./engine.js";
import { DOC } from "./messages.js";
import { PLUGIN_ID, type PlacedDoc, type WordModel } from "./model.js";
import { STORY_COMMANDS, type StoryCommandResult } from "./story/ids.js";
import { docTemplateFields } from "./template-fields.js";
import { WORD_COMMAND } from "./word/commands.js";
import {
  REVIEW_COMMAND,
  type ReviewArgs,
  type ReviewResult,
} from "./word/review.js";

type KindName = "docxDocument" | "block" | "run" | "mergeField";

/** The schema rows the manifest declares for `kind` (one declaration). */
export function schemaOf(kind: KindName): readonly PropertySchema[] {
  const k = manifestJson.contributes.objectModel.kinds.find(
    (x) => x.kind === kind,
  );
  if (!k)
    throw new Error(
      `paged.doc: the manifest declares no object kind "${kind}"`,
    );
  return k.schema as unknown as readonly PropertySchema[];
}

const decl = (id: string) => {
  const c = manifestJson.contributes.objectModel.commands.find(
    (x) => x.id === id,
  );
  if (!c)
    throw new Error(
      `paged.doc: the manifest declares no typed command "${id}"`,
    );
  return c as unknown as Pick<
    TypedCommandContribution,
    "id" | "title" | "args" | "result"
  >;
};

/** The address of one of this bundle's objects. */
export const docAddress = (kind: KindName, id: string): Address =>
  `plugin:${PLUGIN_ID}/${kind}/${id}`;

/** The schema-driven panel fields (ADR 323 / Wave 4) for the host's shared
 *  `PropertyField`: what the outline panel shows per selection. */
export const PANEL_FIELDS: ReadonlyArray<{
  kind: KindName;
  path: string;
  group: string;
}> = [
  { kind: "docxDocument", path: "fileName", group: "Document" },
  { kind: "docxDocument", path: "blockCount", group: "Document" },
  { kind: "docxDocument", path: "mergeFieldNames", group: "Mail merge" },
  { kind: "mergeField", path: "value", group: "Mail merge" },
  { kind: "run", path: "text", group: "Run" },
];

// ------------------------------------------------------------- kinds

function kindOf(
  model: WordModel,
  kind: KindName,
  title: string,
  content?: ObjectKindContribution["content"],
): ObjectKindContribution {
  return model.kind(kind, {
    title,
    schema: schemaOf(kind),
    ...(content ? { content } : {}),
    // Each is in the Word document of one frame, which its id starts with.
    hostOf: (id) => formatAddress({ kind: "frame", id: id.split("/")[0]! }),
  });
}

/** A Word document: its content is the Word file it keeps. */
function documentKind(
  host: BundleHost,
  model: WordModel,
): ObjectKindContribution {
  const kind = kindOf(model, "docxDocument", t(DOC.kindDocument), {
    kind: "blob",
    mime: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  });
  return {
    ...kind,
    async get(address, path) {
      if (path !== "content") return kind.get(address, path);
      const part = await kind.get(address, "sourcePart");
      if (part.kind !== "value") return part;
      const read = host.parts.read(part.value as string);
      const value = await read.catch(() => null);
      if (value) return { kind: "value", value };
      const reason = `${address}: the .docx part is missing`;
      return { kind: "refused", code: "unknownAddress", reason };
    },
  };
}

// ---------------------------------------------------------- commands

const command = <A>(
  id: string,
  handler: (args: A) => Promise<unknown>,
): TypedCommandContribution =>
  ({
    ...decl(id),
    handler: (_ctx: unknown, args: A) => handler(args ?? ({} as A)),
  }) as TypedCommandContribution;

function typedCommands(deps: DocObjectModelDeps): TypedCommandContribution[] {
  const { host, model } = deps;
  const written = async (file: Promise<WordFile>) => {
    const { bytes, fileName } = await file.catch((err: unknown) => {
      if (err instanceof ModelRefusal) throw err;
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`failed: ${why}`, { cause: err });
    });
    return { bytes, fileName };
  };
  return [
    command<{ bytes: Uint8Array; fileName: string; page?: string }>(
      "media.paged.doc.command.placeDoc",
      async ({ fileName, bytes, page }) => {
        const placed = await deps.place(fileName, bytes, page);
        const { document, frame, story } = placed;
        return { document, frame, story };
      },
    ),
    command<{ document: string }>(
      "media.paged.doc.command.exportDocx",
      async (args) => written(deps.exportWord(args.document)),
    ),
    // Doc ADR 616 — "Save as .docx": the Word document the open document
    // is (its save-back, or a new package for a document not from Word).
    command("media.paged.doc.command.saveAsDocx", async () =>
      written(deps.saveAsDocx()),
    ),
    command("media.paged.doc.command.exportOriginal", async () => {
      const kept = await deps.originalFile();
      if (!kept)
        throw new Error(
          "unavailable: this document was not opened from a file",
        );
      return { bytes: kept.bytes, fileName: kept.fileName };
    }),
    // Doc ADR 616 — RTF (Word's clipboard format) with its styles, at the
    // place it names, else at the caret. The system clipboard does not carry
    // RTF to bundles yet (contract C8), so the RTF comes as the argument.
    command<{ rtf: string; story?: string; offset?: number }>(
      "media.paged.doc.command.pasteRtf",
      async (args) => {
        if (args.story !== undefined) return model.run("pasteRtf", args);
        const caret = host.text?.caret();
        if (!caret)
          throw new Error(
            "unavailable: no text caret; name the story and the offset",
          );
        const story = formatAddress({ kind: "story", id: caret.storyId });
        return model.run("pasteRtf", { ...args, story, offset: caret.offset });
      },
    ),
    command<{ document: string; values: Record<string, string> }>(
      "media.paged.doc.command.fillMergeFields",
      (args) => model.run("fillMergeFields", args),
    ),
  ];
}

/** The typed twins of the Word commands (ADR 323): no arguments, an empty
 *  result; each runs the same command the shortcut and the control bar run,
 *  on the host's current text selection. */
function wordTypedCommands(
  deps: DocObjectModelDeps,
): TypedCommandContribution[] {
  return Object.values(WORD_COMMAND).map((id) =>
    command(id, async () => {
      if (!(await deps.wordCommand?.(id)))
        throw new Error(
          `unavailable: ${id} needs the Word chrome (an edit context and a text selection)`,
        );
      return {};
    }),
  );
}

/** Doc ADR 613 — the typed twins of the review commands: each takes the
 *  arguments its command reads (a change or comment id, an author, a text)
 *  and answers `{ applied, id? }`; nothing at the caret answers `applied:
 *  false`. */
function reviewTypedCommands(
  deps: DocObjectModelDeps,
): TypedCommandContribution[] {
  return Object.values(REVIEW_COMMAND).map((id) =>
    command<ReviewArgs>(id, async (args) => {
      const out = await deps.reviewCommand?.(id, args);
      if (out === undefined || out === false)
        throw new Error(
          `unavailable: ${id} needs the Word chrome (the wordDocument context)`,
        );
      return out.id === undefined
        ? { applied: out.applied }
        : { applied: out.applied, id: out.id };
    }),
  );
}

/** Doc ADR 630 — the typed twins of the story commands: no arguments;
 *  each runs what its menu row runs and answers `{ applied, story? }`, the
 *  story shown or gone to (Go to next overset story with none overset
 *  answers `applied: false`). */
function storyTypedCommands(
  deps: DocObjectModelDeps,
): TypedCommandContribution[] {
  return STORY_COMMANDS.map((id) =>
    command(id, async () => {
      const out = await deps.storyCommand?.(id);
      if (out === undefined || out === false)
        throw new Error(
          `unavailable: ${id} needs the story contribution (the editor's shell)`,
        );
      return out.storyId === undefined
        ? { applied: out.applied }
        : { applied: out.applied, story: `story:${out.storyId}` };
    }),
  );
}

// ------------------------------------------------------------ entry

export interface DocObjectModelDeps {
  host: BundleHost;
  model: WordModel;
  /** Place a Word file on `page`, else on the one in view, and show it. */
  place(name: string, bytes: Uint8Array, page?: string): Promise<PlacedDoc>;
  /** The Word document `document` names as a Word file, with what was edited
   *  since. */
  exportWord(document: string): Promise<WordFile>;
  /** Doc ADR 616 — the open document as a .docx (save-back, or a new
   *  package for a document that did not come from Word). */
  saveAsDocx(): Promise<WordFile>;
  /** Doc ADR 633 — the file the open document was opened from, as it was;
   *  null when it came from none. */
  originalFile(): Promise<WordFile | null>;
  /** Run a Word command by id (the Word chrome, ADR 608); false when the
   *  chrome is not contributed or the id is not a Word command. */
  wordCommand?(id: string): Promise<boolean>;
  /** Doc ADR 613 — run a review command by id with its typed arguments;
   *  false when the id is not one, undefined without the Word chrome. */
  reviewCommand?(
    id: string,
    args: ReviewArgs,
  ): Promise<ReviewResult | false | undefined>;
  /** Doc ADR 630 — run a story command by id; false when the id is not
   *  one or the story contribution is not there yet. */
  storyCommand?(id: string): Promise<StoryCommandResult | false>;
}

/** The bundle's object model (headless). */
export function createDocObjectModel(
  deps: DocObjectModelDeps,
): ObjectModelContribution {
  const { host, model } = deps;
  return {
    kinds: [
      documentKind(host, model),
      kindOf(model, "block", t(DOC.kindBlock)),
      kindOf(model, "run", t(DOC.kindRun)),
      kindOf(model, "mergeField", t(DOC.kindMergeField)),
    ],
    commands: [
      ...typedCommands(deps),
      ...wordTypedCommands(deps),
      ...reviewTypedCommands(deps),
      ...storyTypedCommands(deps),
    ],
    // Editor plan G3a: a paragraph's text, a merge field, a list's items.
    templateFields: docTemplateFields(host, model),
    batch: (ops) => model.answerBatch(ops),
  };
}

/** Register it with the host. */
export function contributeDocObjectModel(
  deps: DocObjectModelDeps,
): ObjectModelHandle {
  return deps.host.contribute.objectModel(createDocObjectModel(deps));
}
