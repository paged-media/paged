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

// The PowerPoint file as a document of its own (editor ADR 1266; slide ADR
// 730): New, Open and Save of an application whose files are PowerPoint's.
// The deck is pages in the editor's engine, so the editor keeps its changes,
// its undo and its saved state; what is here is how such a file begins and is
// written.

import type {
  BundleHost,
  DocumentFile,
  DocumentFormat,
  DocumentKindContribution,
  LossEntry,
} from "@paged-media/plugin-api";
import { perDocument } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import { frameText, titleFrame } from "./edit-text.js";
import type { DeckFormat, ImportReport } from "./engine.js";
import { slideEngine } from "./engine.js";
import { POTX_MIME, PPSX_MIME, PPTX_MIME } from "./deck-export.js";
import { slideLossDiagnostics } from "./losses.js";
import { KIND } from "./messages.js";

export const DECK_KIND_ID = "media.paged.slide.documentKind.deck";
export const EXPORT_ORIGINAL_COMMAND =
  "media.paged.slide.command.exportOriginal";

/** What the kind asks of the bundle it belongs to. */
export interface DeckFiles {
  /** Put a deck on screen as the document. Rejects with the reason, and the
   *  open document stays. Of a `blank` one nothing is reported: it is
   *  nobody's file. */
  open(name: string, bytes: Uint8Array, blank: boolean): Promise<ImportReport>;
  /** The deck on screen as a file, with its edits. Rejects when it cannot be
   *  written: it never answers the file as it was opened. */
  write(
    format: DeckFormat,
  ): Promise<{ bytes: Uint8Array; losses: LossEntry[] }>;
  /** The PowerPoint file the document keeps, as it was opened. */
  original(): Promise<{ bytes: Uint8Array; fileName: string } | null>;
}

/** What an application of PowerPoint decks opens and saves. A deck with
 *  macros (`.pptm`) is not among them: its macros could not be kept. */
export function deckFormats(): readonly DocumentFormat[] {
  return [
    {
      id: "pptx",
      label: t(KIND.pptx),
      extensions: [".pptx"],
      mimeType: PPTX_MIME,
    },
    {
      id: "potx",
      label: t(KIND.potx),
      extensions: [".potx"],
      mimeType: POTX_MIME,
      template: true,
    },
    // Read, and saved as a presentation under the same name.
    {
      id: "ppsx",
      label: t(KIND.ppsx),
      extensions: [".ppsx"],
      mimeType: PPSX_MIME,
      save: false,
      template: false,
    },
  ];
}

/** What is known of an open deck. */
interface Opened {
  /** It began blank: the file it keeps is nobody's. */
  blank: boolean;
  /** The file it was opened from; null: it was not opened here (a recovery
   *  copy). */
  name: string | null;
  /** The empty title of a new deck's first slide. */
  title: string | null;
}

function deckKind(
  host: BundleHost,
  open: { readonly current: Opened },
  files: DeckFiles,
): DocumentKindContribution {
  async function show(file: DocumentFile, blank = false): Promise<void> {
    const report = await files.open(file.name, file.bytes, blank);
    const title = blank ? titleFrame(report) : null;
    Object.assign(open.current, { blank, name: file.name, title });
  }
  return {
    id: DECK_KIND_ID,
    title: t(KIND.title),
    formats: deckFormats(),
    async newDocument(template) {
      if (template) return show(template);
      const language = globalThis.navigator?.language ?? "";
      const bytes = (await slideEngine()).blankDeck(language);
      return show({ name: t(KIND.blankName), bytes, mimeType: "" }, true);
    },
    open: (file) => show(file),
    // What is typed is in the document as it is typed; the speaker notes are
    // handed over before a save (notes-drafts.ts).
    finishEdit: () => Promise.resolve(),
    async serialize(format) {
      const { bytes, losses } = await files.write(
        format === "potx" ? "potx" : "pptx",
      );
      // The writer's own sentences name shapes and parts: they are in
      // Activity and errors, and here is how many there are.
      const lost = slideLossDiagnostics(losses).filter(
        (d) => d.severity !== "info",
      );
      return {
        bytes,
        losses:
          lost.length > 0 ? [t(KIND.changesLost, { count: lost.length })] : [],
      };
    },
    async startAt() {
      const { title } = open.current;
      return title ? frameText(host, { kind: "textFrame", id: title }) : null;
    },
  };
}

/** Offer the kind, and the file a deck was opened from as a file of its
 *  own. `active`: this editor is an application of PowerPoint files. */
export function contributeDeckKind(
  host: BundleHost,
  files: DeckFiles,
): { active: boolean; dispose(): void } {
  const open = perDocument(host, (): Opened => ({
    blank: false,
    name: null,
    title: null,
  }));
  const parts: Array<{ dispose(): void }> = [open];
  let active = false;
  if (host.supports("shell.saveFile@1"))
    parts.push(
      host.contribute.command({
        id: EXPORT_ORIGINAL_COMMAND,
        title: t(KIND.exportOriginal),
        category: "Slide",
        when: () => active,
        handler: async () => {
          const kept = open.current.blank ? null : await files.original();
          if (kept)
            return host.shell.saveFile({
              suggestedName: open.current.name ?? kept.fileName,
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
  if (
    host.supports("contribute.documentKind@1") &&
    host.supports("document.openNative@1")
  ) {
    const registered = host.contribute.documentKind(
      deckKind(host, open, files),
    );
    parts.push(registered);
    ({ active } = registered);
  }
  return {
    active,
    dispose() {
      for (const part of parts) part.dispose();
    },
  };
}
