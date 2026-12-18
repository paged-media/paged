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

// The Export bar's targets over the real engine (Direct Layout 09.73,
// 09.74; editor ADR 1254): the bar exports what its target pills choose.
// For the PDF job its main action is the next step (Review issue while a
// finding stands, else Export PDF…), and switching targets writes nothing
// and keeps the job; for page images it states the files, their pixel size
// and whether their names are unique before the batch is enabled, and a
// name two pages share refuses the batch, named.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { readCheckView, readOutputJob, setOutputJob } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { renameArtboardMutation } from "@paged-media/tools";

import { ExportToolbar, PrepressToolbar } from "../../src/cockpit/toolbars";
import { setImageSettings } from "../../src/panels/output/export-targets";
import { apply } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action, activateProfile } from "./support/cockpit";
import { CHECKS, OVERSET, checksDocument, withInter } from "./support/checks";

// The job's form and the image settings are stored: each test starts
// from the defaults.
beforeEach(() => localStorage.clear());
afterEach(() => unmountAll());

function Bars({ paged }: { paged: unknown }) {
  return (
    <>
      <PrepressToolbar paged={paged} />
      <ExportToolbar paged={paged} />
    </>
  );
}

type H = PanelHarness<unknown>;

/** The checks document (its story on page 2) grown to `pages` pages. */
async function mountBars(pages: number): Promise<H> {
  const h = await mountPanel(Bars, {
    id: "test.bars",
    document: checksDocument(),
    scene: async ({ client }) => {
      await activateProfile(client);
      await apply(client, {
        op: "batch",
        args: {
          ops: Array.from({ length: pages - 2 }, () => ({
            op: "insertPage",
            args: { afterPageId: CHECKS.page2, masterId: null },
          })),
        },
      } as Mutation);
    },
  });
  await withInter(h);
  return h;
}

/** Every object URL the page makes: a download writes one. */
function watchFiles(): { made: () => number; restore: () => void } {
  const real = URL.createObjectURL;
  let made = 0;
  URL.createObjectURL = ((obj: Blob | MediaSource) => {
    made += 1;
    return real.call(URL, obj);
  }) as typeof URL.createObjectURL;
  return {
    made: () => made,
    restore: () => {
      URL.createObjectURL = real;
    },
  };
}

const next = (h: H) =>
  h.root.querySelector("[data-export-next]")!.getAttribute("data-export-next");
const summary = (h: H) =>
  h.root.querySelector("[data-export-pdf-job]")?.textContent ?? null;

describe("Export bar: the PDF job", () => {
  test("DL-09.73 — switch to page images and back: the PDF/X-4 job, its 96-page range and its unresolved issue are still there, and no file is created", async () => {
    covers("panel:paged.preflight");
    const h = await mountBars(96);
    await h.act(() =>
      setOutputJob(h.scope, {
        preset: "builtin:press",
        name: "Press edition",
        form: { ...readOutputJob(h.scope).form, standard: "pdfx4" },
      }),
    );
    await h.mutate(OVERSET);
    await h.settle();
    await h.click(action(h.root, "prepress-validate"));
    await h.settle();
    const files = watchFiles();
    try {
      const view = readCheckView(h.scope, "pdf");
      expect(view.status).toBe("current");
      expect(view.result!.findings.length).toBeGreaterThan(0);
      const before = summary(h)!;
      expect(before).toMatch(
        /^Press edition · PDF\/X-4 · All 96 pages · .+ · 1 finding$/,
      );
      // The next step is the issue, not the export.
      expect(next(h)).toBe("review-issue");
      const from = h.mark();
      const exports = h.sent("exportPdf").length;

      // Page images: the image plan, the PDF job out of view.
      await h.click(action(h.root, "export-image"));
      expect(next(h)).toBe("export-images");
      expect(summary(h)).toBeNull();
      expect(
        h.root.querySelector("[data-export-image-bar-plan]")!.textContent,
      ).toMatch(/^96 files · /);

      // And back: the same job, range and issue, nothing written.
      await h.click(action(h.root, "export-target-pdf"));
      expect(next(h)).toBe("review-issue");
      expect(summary(h)).toBe(before);
      expect(readCheckView(h.scope, "pdf").result).toBe(view.result);
      expect(readOutputJob(h.scope).form.standard).toBe("pdfx4");
      expect(files.made()).toBe(0);
      expect(h.sent("exportPdf").length).toBe(exports);
      expect(h.mutations(from)).toEqual([]);
    } finally {
      files.restore();
    }
  }, 120_000);
});

describe("Export bar: page images", () => {
  test("DL-09.74 — pages 6–17: twelve files of 1275 × 1650 px under unique names; two boards of one name disable the batch and name the collision", async () => {
    covers("panel:paged.export-center");
    const h = await mountBars(20);
    await h.act(() =>
      setImageSettings(h.scope, { scope: "range", range: "6-17", dpi: 150 }),
    );
    await h.click(action(h.root, "export-image"));
    await h.settle();
    const plan = () =>
      h.root.querySelector("[data-export-image-bar-plan]")!.textContent;
    const names = () => h.root.querySelector("[data-export-image-bar-names]")!;
    const runChip = () => action(h.root, "export-images-run");
    expect(plan()).toBe("12 files · 1275 × 1650 px");
    expect(names().getAttribute("data-export-image-bar-names")).toBe("unique");
    expect(names().textContent).toBe("Names unique");
    expect(runChip().disabled).toBe(false);
    expect(runChip().textContent).toContain("Export 12 images");

    // Two pages of the range named "Cover": the batch is refused, named.
    const ids = h.handle!.pageIds.map(String);
    await h.mutate(renameArtboardMutation(ids[6]!, "Cover") as never);
    await h.mutate(renameArtboardMutation(ids[8]!, "Cover") as never);
    await h.settle();
    expect(names().getAttribute("data-export-image-bar-names")).toBe("collide");
    expect(names().textContent).toBe("Cover.png would be written twice");
    expect(runChip().disabled).toBe(true);
    expect(plan()).toBe("12 files · 1275 × 1650 px");
  }, 120_000);
});
