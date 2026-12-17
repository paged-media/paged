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

// File ▸ Export PDF… — the guided PDF export (editor ADR 1221; the UX
// strategy's §6.6; UXI-FIL-004, UXI-FIL-005, UXI-FBK-003, UXI-FBK-004;
// UX audit F-12).
//
// One dialog, read top to bottom as the flow it is:
//
//   1. OUTPUT — a preset, the standard, the output intent, colour, the
//      pages (all, the page in view, or a range), bleed, marks, what to
//      include, image downsampling; the destination is the browser's
//      downloads, named before the export runs. Kit controls throughout
//      (`KitSelect`, `KitCheckbox`, segments), not the platform's.
//   2. READINESS — checked live from the options and what the document
//      says about itself, BEFORE anything starts (`export-readiness.ts`):
//      a blocker refuses the export with its reason and the panel that
//      fixes it (PDF/X-4 without an output intent is refused, never
//      written as if it met the standard: ADR 238); a warning is said and
//      the export may go ahead.
//   3. PREVIEW — the facts of the file: pages, page size, bleed, colour,
//      fonts, transparency, images, destination.
//   4. EXPORT — the stages as they happen: preparing, page n of N (the one
//      measurable stage, with a determinate bar), finishing; Cancel aborts
//      between pages and the engine drops its session.
//   5. RESULT — a PDF is only reported when its bytes are one (`%PDF-`);
//      the dialog closes and the one toast channel (editor ADR 1219) names
//      the file, the pages, where it went and the findings, with a way to
//      them. A failure stays in the dialog, worded as action, reason and
//      "Nothing changed." (an export never changes the document).
//
// A controlled React form, not a catalog composition: the fields are
// interdependent and the dialog owns the export loop (`client.exportPdf`
// page by page with an AbortController). `paged.file.exportPdf` only opens
// it through the editor's dialog event.
//
// The folder: `dialog-events.ts` (the open/close bus and the exported-results
// channel), `options.ts` and `presets.ts` (the form and the presets as
// stored), `facts.ts` (the document facts checked and previewed), `run.ts`
// (a run's phases, its wire options and how its result is told),
// `ExportPdfForm.tsx` (the form's state and the export loop) and one
// component per step (`OutputSection`, `PresetRows`, `ReadinessSection`,
// `PreviewSection`, `RunStatus`), with `Row` and `styles.ts`.

import { useEffect, useState } from "react";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useScoped } from "../../state/editor-scope";
import { DIALOG, EXPORTED } from "./dialog-events";
import { ExportPdfForm } from "./ExportPdfForm";

export function ExportPdfDialog() {
  const [open, setOpen] = useState(false);
  // The editor's dialog event (the notifyPalette pattern).
  const dialog = useScoped(DIALOG);
  useEffect(
    () => dialog.subscribe((action) => setOpen(action === "open")),
    [dialog],
  );
  // The last export's findings belong to its document.
  const client = useCanvasClient();
  const exported = useScoped(EXPORTED);
  useEffect(
    () =>
      client.subscribe((msg) => {
        if (msg.kind === "documentLoaded") exported.last = null;
      }),
    [client, exported],
  );
  // The form mounts while the dialog is open, so its collections are read
  // then and not for the life of the editor.
  return open ? <ExportPdfForm onClose={() => setOpen(false)} /> : null;
}
