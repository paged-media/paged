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

// Export in progress, cancelled (Direct Layout 13.20; editor ADR 1221,
// amended 2026-12-17), over the real engine: Cancel while page 36 of a
// press export (PDF/X-4) is being written ends the export session before
// page 37, nothing is handed to the browser as a download, and the press
// preset stays chosen for a retry. The document is a new blank one, which
// declares no CMYK working space: the press preset takes the profile the
// engine already holds as its output intent. A finished export says
// "Download started", never that a file was written.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { CanvasClient } from "@paged-media/client";
import { notifyExportPdfDialog } from "@paged-media/shell";

import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  settle,
} from "./support/file-shell";

afterEach(() => {
  disposeFileShell();
  cleanup();
});

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error(`never: ${what}`);
}

/** A license-clear CMYK profile (a naive ink model, no copyright). */
const PROFILE = new Uint8Array(
  await Bun.file(
    new URL("../../demos/assets/demo-cmyk.icc", import.meta.url),
  ).arrayBuffer(),
);

describe("Direct Layout 13.20: Export in progress", () => {
  test("DL-13.20 — Cancel while page 36 of a press export is written ends the session before page 37; no PDF is downloaded and the press preset stays for a retry", async () => {
    const s = await mountFileShell();
    // A 40-page blank document, opened as a file; the engine holds a CMYK
    // profile (a host's, or one loaded before) the document does not name.
    await s.client.newBlankDocument(612, 792, undefined, { pages: 40 });
    const bytes = await s.client.exportPaged();
    await s.open(countingHandle("Proof.paged", bytes));
    expect(await s.pageCount()).toBe(40);
    await s.client.registerColorProfile("Press CMYK", PROFILE);

    // Count the pages the engine writes, and press Cancel while the 36th
    // is being written.
    const client = s.client as CanvasClient & Record<string, unknown>;
    const writePage = client.exportPdfPage.bind(client);
    const cancelSession = client.cancelPdfExport.bind(client);
    let written = 0;
    let cancelled = 0;
    client.exportPdfPage = async (session: number) => {
      written += 1;
      if (written === 36) {
        fireEvent.click(q("[data-export-cancel]")!);
      }
      return writePage(session);
    };
    client.cancelPdfExport = async (session: number) => {
      cancelled += 1;
      return cancelSession(session);
    };
    const downloads: string[] = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    };
    try {
      await act(async () => notifyExportPdfDialog(s.scope, "open"));
      await settle();
      const preset = q<HTMLSelectElement>("[data-export-preset]")!;
      await act(async () => {
        fireEvent.change(preset, { target: { value: "builtin:print-marks" } });
      });
      // PDF/X-4, with the held profile as its output intent.
      expect(q<HTMLSelectElement>("[data-export-standard]")!.value).toBe(
        "pdfx4",
      );
      expect(q<HTMLSelectElement>("[data-export-profile]")!.value).toBe(
        "Press CMYK",
      );
      await until(
        () =>
          q("[data-export-dialog]")?.hasAttribute("data-export-ready") ?? false,
        "the export is ready",
      );
      expect(q("[data-export-dialog]")?.textContent).toContain(
        "PDF/X-4 embeds Press CMYK as its output intent.",
      );
      await act(async () => {
        fireEvent.click(q("[data-export-confirm]")!);
      });
      await until(
        () =>
          q("[data-export-dialog]")?.getAttribute("data-export-status") !==
            "exporting" && written >= 36,
        "the export ended",
      );
      expect(written).toBe(36);
      expect(cancelled).toBe(1);
      expect(downloads).toEqual([]);
      // The dialog stays, the run is reported as cancelled, and the preset
      // is still the one chosen: Export runs it again.
      expect(q("[data-export-dialog]")).not.toBeNull();
      expect(q("[data-export-dialog]")?.textContent).toContain("cancel");
      expect(q<HTMLSelectElement>("[data-export-preset]")!.value).toBe(
        "builtin:print-marks",
      );
      expect(q("[data-export-dialog]")?.hasAttribute("data-export-ready")).toBe(
        true,
      );
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
  });
});
