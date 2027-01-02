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

// The Word file as a document of its own (editor ADR 1266; doc ADR 633):
// New, Open and Save of an application whose files are Word's. The document
// is pages in the editor's engine, so the editor keeps its changes, its undo
// and its saved state; what is here is how such a file begins and is written.

import type {
  BundleHost,
  DocumentFile,
  DocumentFormat,
  DocumentKindContribution,
} from "@paged-media/plugin-api";
import { perDocument } from "@paged-media/helpers";
import { lossDiagnostics } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { blankWord, type FileReport, type WordFile } from "./engine.js";
import { ODT_MIME_TYPES, WORD_MIME_TYPES } from "./files.js";
import { KIND } from "./messages.js";

export const WORD_KIND_ID = "media.paged.doc.documentKind.word";
export const EXPORT_ORIGINAL_COMMAND = "media.paged.doc.command.exportOriginal";

/** What the kind asks of the bundle it belongs to. */
export interface WordFiles {
  /** Put a file on screen as the document. Rejects with the reason, and the
   *  open document stays. Of a `blank` one nothing is reported: it is
   *  nobody's file. */
  open(name: string, bytes: Uint8Array, blank: boolean): Promise<FileReport>;
  /** The document on screen as a Word file, with its edits. Rejects when it
   *  cannot be written: it never answers the file as it was opened. */
  write(): Promise<WordFile>;
  /** The story the document's text begins in. */
  firstStory(): string | null;
  /** The Word file the document keeps, as it was opened. */
  original(): Promise<WordFile | null>;
  /** Does it keep one? */
  keepsOriginal(): Promise<boolean>;
}

/** What an application of Word documents opens and saves. */
export function wordFormats(): readonly DocumentFormat[] {
  const [docx, dotx, docm, dotm, rtf] = WORD_MIME_TYPES;
  const [odt, ott] = ODT_MIME_TYPES;
  const opens = (
    id: string,
    label: string,
    mimeType: string,
    template: boolean,
  ): DocumentFormat => ({
    id,
    label: t(label),
    extensions: [`.${id}`],
    mimeType,
    save: false,
    template,
  });
  return [
    {
      id: "docx",
      label: t(KIND.docx),
      extensions: [".docx"],
      mimeType: docx,
    },
    {
      id: "docm",
      label: t(KIND.docm),
      extensions: [".docm"],
      mimeType: docm,
    },
    opens("dotx", KIND.dotx, dotx, true),
    opens("dotm", KIND.dotm, dotm, true),
    // Read, and saved as a Word document under the same name.
    opens("rtf", KIND.rtf, rtf, false),
    opens("odt", KIND.odt, odt, false),
    opens("ott", KIND.ott, ott, true),
  ];
}

/** What the written file does not say as the document does. The writer's own
 *  sentences name blocks and runs: they are in Activity and errors, and here is how
 *  many there are. */
function lossLines(written: WordFile): string[] {
  const lost = lossDiagnostics(written.losses).filter(
    (d) => d.severity !== "info",
  );
  return lost.length > 0 ? [t(KIND.changesLost, { count: lost.length })] : [];
}

/** What is known of an open document. */
interface Opened {
  /** It has macros, which decides the type of its file; null: it was not
   *  opened here (a recovery copy). */
  macros: boolean | null;
  /** It began blank: the file it keeps is nobody's. */
  blank: boolean;
  /** It keeps the Word file it came from, or one that was placed in it. */
  keeps: boolean;
}

function wordKind(
  open: { readonly current: Opened },
  files: WordFiles,
): DocumentKindContribution {
  async function show(file: DocumentFile, blank = false): Promise<void> {
    const { macros } = await files.open(file.name, file.bytes, blank);
    Object.assign(open.current, { macros, blank });
  }
  return {
    id: WORD_KIND_ID,
    title: t(KIND.title),
    formats: wordFormats(),
    savesAs(format) {
      const { macros } = open.current;
      return macros === null || (format === "docm") === macros;
    },
    async newDocument(template) {
      if (template) return show(template);
      const bytes = await blankWord(globalThis.navigator?.language ?? "");
      return show({ name: t(KIND.blankName), bytes, mimeType: "" }, true);
    },
    open: (file) => show(file),
    // What is typed is in the document as it is typed.
    finishEdit: () => Promise.resolve(),
    async serialize(format) {
      const written = await files.write();
      // The writer decides by the macros the document keeps.
      const macros = /\.docm$/i.test(written.fileName);
      if (macros !== (format === "docm"))
        throw new Error(t(macros ? KIND.hasMacros : KIND.noMacros));
      return { bytes: written.bytes, losses: lossLines(written) };
    },
    async startAt() {
      const storyId = files.firstStory();
      return storyId === null ? null : { storyId, start: 0, end: 0 };
    },
  };
}

/** The kind as the bundle has it. */
export interface WordKind {
  /** This editor is an application of Word files. */
  active: boolean;
  /** The file the document was opened from, as it was; null: from none. */
  original(): Promise<WordFile | null>;
  /** A Word file was placed in the document on screen. */
  placed(): void;
  dispose(): void;
}

/** Offer the kind, and the file a document was opened from as a file of its
 *  own. */
export function contributeWordKind(
  host: BundleHost,
  files: WordFiles,
): WordKind {
  const open = perDocument(host, (): Opened => ({
    macros: null,
    blank: false,
    keeps: false,
  }));
  const parts: Array<{ dispose(): void }> = [open];
  const original = async () =>
    open.current.blank ? null : await files.original();
  if (host.supports("shell.saveFile@1")) {
    const look = async () => {
      const into = open.current;
      into.keeps = await files.keepsOriginal().catch(() => false);
    };
    void look();
    parts.push(
      host.document.onDidOpen(() => void look()),
      host.contribute.command({
        id: EXPORT_ORIGINAL_COMMAND,
        title: t(KIND.exportOriginal),
        category: "Word",
        when: () => open.current.keeps && !open.current.blank,
        handler: async () => {
          const kept = await original();
          if (kept)
            return host.shell.saveFile({
              suggestedName: kept.fileName,
              bytes: kept.bytes,
            });
          host.notify({
            action: t(KIND.exportingOriginal),
            outcome: "invalid-input",
            reason: t(KIND.noOriginal),
            documentChanged: false,
          });
          return false;
        },
      }),
    );
  }
  let active = false;
  if (
    host.supports("contribute.documentKind@1") &&
    host.supports("document.openNative@1")
  ) {
    const registered = host.contribute.documentKind(wordKind(open, files));
    parts.push(registered);
    ({ active } = registered);
  }
  return {
    active,
    original,
    placed: () => void (open.current.keeps = true),
    dispose() {
      for (const part of parts) part.dispose();
    },
  };
}
