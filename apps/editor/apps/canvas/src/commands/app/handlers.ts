/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The closures a host binds to the canvas app's own commands.

export interface AppCommandHandlers {
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
  /** Tells when there is something to undo or redo, or no longer. */
  onUndoStepsChange?: (listener: () => void) => { dispose(): void };
  /** Pick a `.pdf` and open it as an editable native document through the
   *  paged.pdf importer (pdf.js reconstruction → host.nativeDocument.open).
   *  The counterpart to the shell's "Open IDML…", for the plugin format. */
  openPdf: () => void | Promise<void>;
  /** W3.B2 — serialise the loaded document to an `.idml` package and
   *  trigger a browser download (mirrors Export PDF's download). */
  saveAsIdml: () => void | Promise<void>;
  /** Save the loaded document as a `.paged` container — the same IDML
   *  bytes plus `manifest.json`, the native `document.pgm` model part
   *  and every `paged/<plugin>/…` part the loaded bundles wrote. This
   *  is the format that keeps plugin content; "Save As IDML…" is the
   *  lossy interchange sibling. */
  savePaged: () => void | Promise<void>;
  zoomIn: () => void;
  zoomOut: () => void;
  zoom100: () => void;
  /** An inch of the document as 96 CSS px (about 133 %), about the
   *  viewport's centre. */
  actualSize: () => void;
  /** An inch of the document as an inch on this screen; the calibration
   *  first when there is none. */
  calibratedSize: () => void;
  /** Open the screen calibration. */
  calibrateScreen: () => void;
  /** Back to the place the last explicit navigation left. */
  navigateBack: () => void;
  /** Forward again after Back. */
  navigateForward: () => void;
  zoomFit: () => void;
  fitPage: () => void;
  fitSpread: () => void | Promise<void>;
  fitSelection: () => void | Promise<void>;
  goToPage: (which: "first" | "previous" | "next" | "last") => void;
  /** Fit the page with this id in the window (ADR 1218's "Go to page"). */
  goToPageId?: (pageId: string) => void;
  /** Show a registered panel (Help: Keyboard shortcuts). */
  showPanel?: (panelId: string) => void;
}
