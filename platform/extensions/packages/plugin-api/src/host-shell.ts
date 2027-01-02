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

// Parts of `host.shell`, re-exported from host.ts: how `openPanel` opens a
// panel (extensions ADR 348, amendments 1 and 4; the object it should edit,
// and the list row the focus returns to), and the doors to files and paper.

/** Extensions ADR 348 amendment 1 — how `host.shell.openPanel` opens a
 *  panel. */
export interface OpenPanelOptions {
  /** The object the panel should edit (an ADR 131 address). */
  target?: string;
  /** Amendment 4 — the list row the focus returns to when the user comes
   *  back to the panel from a step it opened. A panel with no such row
   *  ignores it. */
  focus?: PanelFocus;
}

/** Extensions ADR 348 amendment 4 — a list row to give the focus to as a
 *  panel opens: the host shows the row (in its list's search, below),
 *  scrolls it into view, highlights it and focuses it. The selection is
 *  the bundle's own (its list's `selectionBinding`); the host leaves it. */
export interface PanelFocus {
  /** The row's id, as its list reads it (a schema list's `idField`). */
  id: string;
  /** The words the row's list searches by. Absent, the list keeps the
   *  search it has, unless that hides the row: then it is cleared. */
  query?: string;
}

// ------------------------------------------------------------- files

/**
 * The doors a module's own screen has to the person's files and paper. All
 * of them are byte-level by design, so that no DOM `File` or `Blob` crosses
 * the contract, and answer an honest "nothing happened" value rather than
 * throwing.
 */
export interface ShellFiles {
  /** Open the host's file picker and resolve to the chosen files' bytes
   *  (read at the host boundary — the contract never leaks a DOM `File`,
   *  so a bundle stays isolate-ready, K-5 / S-11). Resolves to `[]` when
   *  the user cancels OR no picker is wired (the honest no-picker door);
   *  probe `host.supports("shell.pickFile@1")` for the latter. */
  pickFile(options?: FilePickerOptions): Promise<readonly PickedFile[]>;
  /**
   * K-10 — the WRITE half of the picker door: hand the host bytes to
   * deliver to the user's filesystem under `suggestedName`.
   * The mirror of `pickFile`: bytes cross, never a DOM `File`
   * or a `Blob`, so a bundle stays isolate-ready.
   *
   * Consumer: **paged.image**, which can compute an adjusted
   * PSD/PNG/JPEG but — with `pickFile` READ-only — could only deliver it
   * through the Export Center's exporter registry, so "Save adjusted
   * copy…" was unofferable from the bundle's own panel.
   *
   * Answers `true` when the host ACCEPTED the bytes and handed them to
   * its save path, `false` when it did not — no saver wired (probe
   * `supports("shell.saveFile@1")` to know that up front), the user
   * declined, or the host refused. Never throws: a refused save is a
   * result, like a refused mutation. Honest ceiling: a host backed by
   * the browser's anchor-download cannot observe a user cancel, so
   * `true` means "delivered to the browser's download path", not "a file
   * exists on disk"; a File System Access backing can answer a real
   * `false`.
   */
  saveFile(options: SaveFileOptions): Promise<boolean>;
  /**
   * Open the print dialog on a PDF, and say what became of it. Probe
   * `supports("shell.printPdf@1")`.
   */
  printPdf(options: PrintPdfOptions): Promise<PrintPdfOutcome>;
}

/** What {@link ShellFiles.printPdf} prints. */
export interface PrintPdfOptions {
  /** The PDF's file name: what the dialog calls the job, and the file's
   *  where it has to be handed over instead. */
  suggestedName: string;
  bytes: Uint8Array;
}

/** `"opened"`: the dialog was asked for; whether the person printed, nobody
 *  says. `"downloaded"`: the browser shows none for a PDF, and the person has
 *  the file to print; the host told them. `"refused"`: neither. */
export type PrintPdfOutcome = "opened" | "downloaded" | "refused";

/** What `ShellFiles.saveFile` delivers (K-10) — the inverse of
 *  {@link PickedFile}, field-for-field, so bytes picked from disk can be
 *  handed straight back after an edit. */
export interface SaveFileOptions {
  /** File name incl. extension the host proposes to the user (it may
   *  sanitize or de-duplicate it — the name is a suggestion, not a
   *  path; a bundle can never target a location). */
  suggestedName: string;
  /** The bytes to write. */
  bytes: Uint8Array;
  /** MIME type for the saved file (same field name as `PickedFile`).
   *  Absent ⇒ the host uses `application/octet-stream`. */
  mimeType?: string;
}

/** Filter + multiplicity for `ShellFiles.pickFile` (K-5 / S-11). */
export interface FilePickerOptions {
  /** Accept filter — extensions (leading dot) and/or MIME types, passed
   *  straight to the picker's `accept` (e.g. `[".xlsx"]`). Absent = any. */
  accept?: readonly string[];
  /** Allow choosing more than one file. Default `false`. */
  multiple?: boolean;
}

/** A file the user chose through `pickFile`, bytes already read. */
export interface PickedFile {
  /** File name incl. extension. */
  name: string;
  /** The file's raw bytes. */
  bytes: Uint8Array;
  /** MIME type the browser reported (may be `""`). */
  mimeType: string;
}
