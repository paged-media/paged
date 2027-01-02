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

// The doors to files: `contribute.importer` and `contribute.exporter`, which
// act on the document that is open, and `contribute.documentKind`, which
// brings the document itself.

import type { ComponentType } from "react";

import type {
  Disposable,
  ExporterContribution,
  ImporterContribution,
} from "./editor.js";

export interface FileDoors {
  /**
   * Register a document IMPORTER (K-2 / S-06): claim file extensions /
   * MIME types so an opened file (File menu, drag-drop, or
   * `host.shell.pickFile`) routes its bytes to THIS plugin's `import()`
   * instead of the default IDML loader — the plugin owns what the file
   * becomes (load into its own engine, lower a range, …; it does not
   * replace the document unless it chooses to). Capability-gated: the
   * `id` must be listed in `contributes.importers[]`. Probe
   * `supports("contribute.importer@1")`.
   */
  importer(contribution: ImporterContribution): Disposable;
  /**
   * Register a document EXPORTER (K-2 / S-06): produce bytes for a file
   * type on demand (the export UI lists it and pulls on save).
   * Capability-gated: the `id` must be listed in
   * `contributes.exporters[]`.
   */
  exporter(contribution: ExporterContribution): Disposable;
  /**
   * Register a DOCUMENT KIND (editor ADR 1266): this module's documents are
   * files of their own, and an application whose profile names the kind
   * makes, opens, saves, closes and undoes them through it. The full editor
   * keeps using the module's importer and exporter. Nothing is asked of a
   * kind before the module's `activate` has returned. The `id` must be listed
   * in `contributes.documentKinds[]`. Probe
   * `supports("contribute.documentKind@1")`.
   */
  documentKind(
    contribution: DocumentKindContribution,
  ): DocumentKindRegistration;
}

// --------------------------------------------------------- document kinds
// What an importer and an exporter are not (editor ADR 1266): the DOCUMENT.
// An application whose files are no Paged documents names a kind in its
// profile, and every door that makes, opens, saves, closes or undoes asks
// it. In the full editor the same module's importer and exporter serve.

/** A file format a document kind reads, writes, or both. */
export interface DocumentFormat {
  /** A short stable name, unique in the kind: `"xlsx"`. */
  id: string;
  /** What the person reads: `"Excel workbook"`. */
  label: string;
  /** Leading dot, lower case; the first one is what a new file gets. */
  extensions: readonly string[];
  mimeType: string;
  /** Opens files of this format. Default true. */
  open?: boolean;
  /** Saves in this format. Default true. */
  save?: boolean;
  /** A file of this format is a template: opening one makes a new, untitled
   *  document (`newDocument(template)`). Absent: a format that does not
   *  save is one. `false` with `save: false`: the file opens under its name
   *  and is saved in another format (an RTF letter as `.docx`). */
  template?: boolean;
}

/** A file as a document kind opens it. */
export interface DocumentFile {
  /** The file's name with its extension. */
  name: string;
  bytes: Uint8Array;
  /** `""` when the system gave none. */
  mimeType: string;
}

/** A document written in one format. */
export interface SerializedDocument {
  bytes: Uint8Array;
  /** What this format cannot hold of the document, each in the person's
   *  words ("Macros", "The other 2 sheets"). Empty: nothing is lost. The
   *  host asks before it writes a file that loses something. */
  losses: readonly string[];
}

/** What New asks for, as the person fills it in: a number or a choice's
 *  value, by field id. */
export type NewDocumentAnswers = Readonly<Record<string, number | string>>;

/** One question of `NewDocumentForm`. */
export type NewDocumentField =
  | {
      kind: "number";
      id: string;
      label: string;
      value: number;
      min: number;
      max: number;
      /** Digits after the point; 0, the default: a whole number. */
      decimals?: number;
      /** What it counts, shown beside it: `"px"`. */
      unit?: string;
    }
  | {
      kind: "choice";
      id: string;
      label: string;
      value: string;
      options: readonly { value: string; label: string }[];
    }
  | {
      /** A length, in points: asked for in the editor's unit, or in the one
       *  the form's `unit` field says. */
      kind: "length";
      id: string;
      label: string;
      value: number;
      min: number;
      max: number;
    }
  | {
      /** The unit lengths are shown in, of those the editor has. It begins
       *  with the editor's, which becomes the chosen one with the document;
       *  the answer is its short name, `"mm"`. */
      kind: "unit";
      id: string;
      label: string;
    };

/** What New asks before it makes a document (editor ADR 1268). */
export interface NewDocumentForm {
  /** `"New picture"`. */
  title: string;
  fields: readonly NewDocumentField[];
  /** Common answers to begin with; each sets the fields it names. */
  presets?: readonly {
    id: string;
    label: string;
    answers: NewDocumentAnswers;
  }[];
  /** What the answers make, in a line below the fields, and why it cannot
   *  be made, which holds Create back. */
  check?(answers: NewDocumentAnswers): { problem?: string; note?: string };
}

/** What the host hands a kind's {@link DocumentKindContribution.start}. */
export interface DocumentStartProps {
  /** New, with `answers` in the place of the form. */
  newDocument(answers: NewDocumentAnswers): void;
  /** Open: the host asks for the file. */
  open(): void;
}

/**
 * What an application opens, edits and saves. A kind that shows its document
 * itself (it has a `revision`) marks the element that takes its keys with
 * `data-document-field`: focus comes back there when a menu or a dialog
 * closes.
 */
export interface DocumentKindContribution {
  /** Stable id, `<namespace>.<kind>`: namespace-checked at register. */
  id: string;
  /** What one of its documents is called: `"Workbook"`. */
  title: string;
  /** What it opens and saves. The first one that saves is what a new
   *  document is saved as. */
  formats: readonly DocumentFormat[];
  /** Can the open document be saved in `format` (one that saves) as it is?
   *  A Word document takes the type with macros only when it has some.
   *  Asked while a document is open. Absent: in every one that saves. */
  savesAs?(format: string): boolean;
  /** Make a new document, or one from `template`. Resolves when it is on
   *  screen; rejects when it could not be made, and leaves the open one as
   *  it was. `answers`: what the person said to `newForm`; absent, the kind
   *  makes its usual one (the document an editor starts with). */
  newDocument(
    template?: DocumentFile,
    answers?: NewDocumentAnswers,
  ): Promise<void>;
  /** What New asks first. Absent: nothing, New makes the usual document. */
  newForm?(): NewDocumentForm;
  /** What stands in the centre while no document is open, in the place of the
   *  host's start screen: for an application that begins with a choice (a
   *  template, then the data for it). The editor then starts without a
   *  document. */
  start?: ComponentType<DocumentStartProps>;
  /** Open `file`. Resolves and rejects as `newDocument` does. */
  open(file: DocumentFile): Promise<void>;
  /** Where typing begins in the document `newDocument` or `open` has put on
   *  screen: the host stands the caret there, with the Type tool in hand
   *  where the document's context is entered by tool (`entryMode`). Null,
   *  or no such member: nowhere until the person chooses a place. Only for
   *  a document in the editor's engine. Offsets as `viewport.revealText`
   *  takes them. */
  startAt?(): Promise<{ storyId: string; start: number; end: number } | null>;
  /** Put the edit in progress (a cell being typed) into the document.
   *  Rejects with the reason when it cannot go in; then nothing is saved. */
  finishEdit(): Promise<void>;
  /** Is an edit in progress that the document does not hold yet? Asked when
   *  the page is about to be left, which cannot wait for `finishEdit`.
   *  Absent: never; what an edit context holds the host knows. */
  unfinished?(): boolean;
  /** The document in `format` (a `DocumentFormat.id`), as it is now. It
   *  changes nothing: writing bytes is not saving them. */
  serialize(format: string): Promise<SerializedDocument>;
  /** The document has a file of its own from now on, or another one: a first
   *  save or Save as… wrote it to `name`. What names the document by its
   *  file (a field, an export's suggested name) follows. */
  savedAs?(name: string): void;
  /** The pages on screen are one of the kind's documents that came by
   *  another way than `open` (a recovery copy, kept as pages): do what `open`
   *  does once they are there. Only for a document in the editor's engine. */
  adopted?(): Promise<void>;
  /** Files that go INTO the open document when they are dropped on it: a
   *  picture on a worksheet. Only for a kind that shows its document itself;
   *  what is dropped on pages, the host places. */
  takes?: {
    /** What the drop does, as it says at the pointer: "Put the picture on
     *  the sheet". */
    label: string;
    /** Can the document, as it is now, take the file? Asked while it is
     *  dragged too, when it has no name yet (null). `type` is `""` when the
     *  system gives none. */
    accepts(file: { name: string | null; type: string }): boolean;
    /** Put it in, at that point of the window. Rejects with the reason. */
    take(
      file: DocumentFile,
      at: { clientX: number; clientY: number },
    ): Promise<void>;
  };
  /** Print…: show how the document comes onto paper, and print it from there
   *  with `host.shell.printPdf`. Resolves when that is on screen. Absent: the
   *  host prints the pages the editor's engine holds. */
  print?(): Promise<void>;
  /** Let the document go. The host asked about unsaved work already. */
  close?(): Promise<void>;
  /** Grows with every change, an undone one too. Absent: the document is in
   *  the editor's engine, and the host reads the engine's own. The next
   *  four members come with it. */
  revision?(): number;
  /** Hear the document, its revision or its history change. */
  onDidChange?(listener: () => void): Disposable;
  undo?(): void | Promise<void>;
  redo?(): void | Promise<void>;
  /** What undo and redo would take back and bring back, for the menu to
   *  name; null: nothing. Absent: both always answer. */
  history?(): {
    undo: { label?: string } | null;
    redo: { label?: string } | null;
  };
}

/** The registry an application's document kind is found in. */
export interface DocumentKindRegistry {
  register(contribution: DocumentKindContribution): Disposable;
  /** Does this editor keep the files of the kind `id`? Absent: it keeps
   *  Paged documents. */
  active?(id: string): boolean;
}

/** What registering a kind answers. */
export interface DocumentKindRegistration extends Disposable {
  /**
   * This editor is the kind's application and keeps its files: New, Open
   * and Save come to the kind, and a document of it lives nowhere else. The
   * module restores and stores nothing by itself. False in the full editor,
   * and where a host keeps `.paged` files. It does not change while the
   * editor lives.
   */
  readonly active: boolean;
}
