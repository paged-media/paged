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

// The non-design modes' right inspectors (mode-inspectors.tsx):
//
//   paged.story-inspector   Content mode. The document's story count and
//                           the selected story's status (Direct Layout
//                           17.12; story-status.dom.test.tsx tests it).
//   paged.output-readiness  Prepress mode (the brief's 21.07). The output
//                           job's requirements: live rows from the meta /
//                           fonts / links reads, the check still to do
//                           (artwork at bleed), and the job's verdict over
//                           the rows it requires.
//   paged.review-inspector  Review mode. An honest stub.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { PanelProps } from "@paged-media/shell";

import { ExportToolbar, PrepressToolbar } from "../../src/cockpit/toolbars";
import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import {
  OutputReadinessPanel,
  ReviewInspectorPanel,
  StoryInspectorPanel,
} from "../../src/panels/review/mode-inspectors";
import { apply, richScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  comingSoonTitles,
  enabledControls,
  linksDocument,
  pill,
} from "./support/cockpit";

// The output job's form is stored ("Options as last used"): each test
// starts from the default job.
beforeEach(() => localStorage.clear());
afterEach(unmountAll);

/** Every surface that states the output job, in one editor. */
function OutputSurfaces(props: PanelProps) {
  const { paged } = props;
  return (
    <>
      <OutputReadinessPanel {...props} />
      <PrepressToolbar paged={paged} />
      <ExportToolbar paged={paged} />
      <PreflightPanel />
    </>
  );
}

/** key → [pass, detail] of every checklist row (`null` pass = seam). */
function checks(h: PanelHarness<unknown>) {
  const out: Record<string, { pass: string | null; detail: string }> = {};
  for (const row of h.root.querySelectorAll<HTMLElement>(
    "[data-readiness-row]",
  )) {
    out[row.getAttribute("data-readiness-row")!] = {
      pass: row.getAttribute("data-readiness-pass"),
      detail: row.lastElementChild?.textContent ?? "",
    };
  }
  return out;
}

describe("Story inspector", () => {
  test("no card: nothing selected says what to select; a caret shows its story, and nothing is sent", async () => {
    covers("panel:paged.story-inspector");
    const h = await mountPanel(StoryInspectorPanel, {
      id: "paged.story-inspector",
      scene: richScene,
    });
    expect(comingSoonTitles(h.root)).toEqual([]);
    expect(
      h.root
        .querySelector("[data-story-status]")
        ?.getAttribute("data-story-status"),
    ).toBe("none");
    const from = h.mark();
    await h.caret(h.scene.storyId, 2);
    expect(
      h.root
        .querySelector("[data-story-status]")
        ?.getAttribute("data-story-status"),
    ).toBe(h.scene.storyId);
    expect(h.mutations(from)).toEqual([]);
  });

  test("the story count is the document's, read at load", async () => {
    covers("panel:paged.story-inspector");
    // The load's stats (a document with no story).
    const h = await mountPanel(StoryInspectorPanel, {
      id: "paged.story-inspector",
      document: linksDocument(),
    });
    expect(h.root.textContent).toContain("0 stories");
  });

  test("no document: no count, no story", async () => {
    covers("panel:paged.story-inspector");
    const h = await mountPanel(StoryInspectorPanel, {
      id: "paged.story-inspector",
      document: "none",
    });
    expect(h.root.textContent).not.toMatch(/\d+ stories/);
    expect(comingSoonTitles(h.root)).toEqual([]);
    expect(
      h.root
        .querySelector("[data-story-status]")
        ?.getAttribute("data-story-status"),
    ).toBe("none");
  });

  // The count comes from the stats the engine sends at load and in reply
  // to a content selection; an edit that adds a story sends none, so the
  // header keeps the load's number. Same root as PN-300 (Health).
  test("PN-304: the story count follows the document: two stories added read 2 stories", async () => {
    covers("panel:paged.story-inspector");
    const h = await mountPanel(StoryInspectorPanel, {
      id: "paged.story-inspector",
      scene: richScene,
    });
    expect(((await h.client.collection("stories")) as unknown[]).length).toBe(
      2,
    );
    expect(h.root.textContent).toContain("2 stories");
  });
});

/** A 2 × 2 RGBA PNG (solid green). */
const PNG_2X2 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x72, 0xb6, 0x0d, 0x24, 0x00, 0x00, 0x00, 0x11, 0x49, 0x44,
  0x41, 0x54, 0x78, 0xda, 0x63, 0x50, 0x3a, 0x1a, 0xf7, 0x1f, 0x84, 0x19, 0x60,
  0x0c, 0x00, 0x4d, 0x42, 0x09, 0x11, 0x4f, 0x30, 0xb7, 0xb3, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe("Output readiness", () => {
  test("no document: every row is a seam and there is no verdict", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
      document: "none",
    });
    expect(pill(h.root, "readiness-x4")).toBeNull();
    expect(checks(h).cmyk).toEqual({ pass: null, detail: "—" });
    expect(checks(h).bleed).toEqual({ pass: null, detail: "—" });
  });

  test("a new document without a working CMYK profile: the options as last used meet PDF 1.7, and say so", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
    });
    expect(h.root.querySelector("[data-output-required]")?.textContent).toBe(
      "Required format · PDF 1.7",
    );
    expect(checks(h)).toEqual({
      cmyk: {
        pass: "false",
        detail: "No CMYK profile · not required for PDF 1.7",
      },
      fonts: { pass: "true", detail: "ok" },
      links: { pass: "true", detail: "ok" },
      ppi: { pass: "true", detail: "ok" },
      // The check a bleed setting cannot do: whether the artwork reaches it.
      bleed: { pass: null, detail: "Inspect" },
    });
    expect(pill(h.root, "readiness-x4")).toEqual({
      text: "PDF 1.7 ready",
      tone: "ready",
    });
    expect(
      h.root.querySelector("[data-readiness-fact='bleed-configured']")
        ?.textContent,
    ).toBe("Bleed configured · none");
  });

  test("DL-21.07 — a press job without a profile is blocked everywhere; after a PDF 1.7 proof it still requires its profile", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputSurfaces, {
      id: "paged.output-readiness",
    });
    const select = h.root.querySelector<HTMLSelectElement>(
      "[data-output-job-select]",
    )!;
    const blocked = () =>
      h.root.querySelector("[data-output-blocked]")?.textContent ?? null;
    // Blocked on every surface that states the job: the bars, Preflight.
    const blockedEverywhere = () => ({
      prepress: h.root
        .querySelector("[data-prepress-job]")
        ?.hasAttribute("data-job-blocked"),
      export: h.root
        .querySelector("[data-export-pdf-job]")
        ?.hasAttribute("data-job-blocked"),
      preflight: h.root.querySelector("[data-check-blocker]") !== null,
    });
    await h.choose(select, "builtin:press");
    expect(blockedEverywhere()).toEqual({
      prepress: true,
      export: true,
      preflight: true,
    });
    expect(h.root.querySelector("[data-prepress-job]")?.textContent).toMatch(
      /^Press quality \(PDF\/X-4, marks\) · PDF\/X-4 · .+ · Export blocked$/,
    );
    expect(h.root.querySelector("[data-output-required]")?.textContent).toBe(
      "Required format · PDF/X-4",
    );
    expect(blocked()).toBe(
      "Export blocked. Choose a CMYK output intent for this job.",
    );
    expect(pill(h.root, "readiness-x4")?.text).toBe("Not ready");
    expect(checks(h).cmyk).toEqual({
      pass: "false",
      detail: "Choose profile…",
    });
    await h.choose(select, "builtin:print");
    expect(blocked()).toBeNull();
    expect(pill(h.root, "readiness-x4")?.text).toBe("PDF 1.7 ready");
    expect(blockedEverywhere()).toEqual({
      prepress: false,
      export: false,
      preflight: false,
    });
    await h.choose(select, "builtin:press");
    expect(blocked()).toBe(
      "Export blocked. Choose a CMYK output intent for this job.",
    );
    expect(h.root.querySelector("[data-output-required]")?.textContent).toBe(
      "Required format · PDF/X-4",
    );
    expect(blockedEverywhere()).toEqual({
      prepress: true,
      export: true,
      preflight: true,
    });
  });

  test("missing and low-res links fail their rows with counts", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
      document: linksDocument(),
    });
    expect(checks(h).links).toEqual({ pass: "false", detail: "2 missing" });
    expect(checks(h).ppi).toEqual({ pass: "false", detail: "1 low-res" });
  });

  test("a placement with no recorded resolution is unknown, not ok", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
      scene: richScene,
    });
    // An image placed in the editor, its link named and its bytes inline:
    // it resolves (ok) and its PPI is not recorded. A link nothing resolves
    // reads missing instead (SCR-14, engine ADR 198), and a missing link
    // has no PPI to be unknown.
    await h.act(async () => {
      await apply(h.client, {
        op: "placeImage",
        args: { elementId: String(h.scene.rect.id), uri: "file:///p/x.png" },
      } as never);
      await apply(h.client, {
        op: "replaceImageBytes",
        args: {
          elementId: String(h.scene.rect.id),
          bytes: Array.from(PNG_2X2),
        },
      } as never);
    });
    expect(checks(h).links).toEqual({ pass: "true", detail: "ok" });
    expect(checks(h).ppi).toEqual({ pass: "unknown", detail: "1 unknown" });
  });

  test("a font the text names and the session lacks fails the fonts row, live", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
      scene: richScene,
    });
    expect(checks(h).fonts).toEqual({ pass: "true", detail: "ok" });
    await h.mutate({
      op: "set",
      args: {
        address: `storyRange:${h.scene.storyId}@0..5`,
        path: "characterFontFamily",
        value: { type: "text", value: "Courier" },
      },
    } as never);
    expect(checks(h).fonts).toEqual({ pass: "false", detail: "1 missing" });
  });

  test("the Color section folds, and the panel sends nothing", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
    });
    const from = h.mark();
    const color = enabledControls(h.root).find(
      (c) => c.textContent === "Color",
    )!;
    const words = "Profile, rendering intent and ink limits";
    expect(h.root.textContent).not.toContain(words);
    await h.click(color);
    expect(h.root.textContent).toContain(words);
    expect(h.mutations(from)).toEqual([]);
  });

  // UX audit F-39 (fixed, ADR 245): the Prepress checklist read "Bleed 3 mm"
  // while every length elsewhere was in points.
  test("PN-303 (UX F-39): the bleed row reads in the document's unit, not mm", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
    });
    const bleed = h.root.querySelector('[data-readiness-row="bleed"]')!;
    expect(bleed.textContent).not.toContain("mm");
  });
});

describe("Review inspector", () => {
  test("an honest stub on any document: the card, no control, nothing sent", async () => {
    covers("panel:paged.review-inspector");
    for (const document of ["none", "blank"] as const) {
      const h = await mountPanel(ReviewInspectorPanel, {
        id: "paged.review-inspector",
        document,
      });
      expect(comingSoonTitles(h.root)).toEqual(["Approvals coming soon"]);
      expect(h.root.textContent).toContain(
        "Approve, request changes and version compare land with the collaboration backend.",
      );
      expect(enabledControls(h.root)).toEqual([]);
      expect(h.mutations()).toEqual([]);
      h.unmount();
    }
  });
});
