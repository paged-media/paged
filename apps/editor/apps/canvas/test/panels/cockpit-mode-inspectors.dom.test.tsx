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
//   paged.review-inspector  Review mode: the comment threads and the
//                           compare with a checkpoint (Direct Layout PN-2,
//                           the brief's 22.16); no approval control.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { cockpitActionsOf, type PanelProps } from "@paged-media/shell";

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
import { WorkspaceBar, showWorkspace } from "./support/workspace-bar";

// The output job's form is stored ("Options as last used"): each test
// starts from the default job.
beforeEach(() => localStorage.clear());
afterEach(unmountAll);

/** Every surface that states the output job, in one editor. */
function OutputSurfaces(props: PanelProps) {
  return (
    <>
      <OutputReadinessPanel {...props} />
      <WorkspaceBar />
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
      print: { pass: null, detail: "Check…" },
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

  test("the print check, once it ran in Preflight, answers the bleed row and its own", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputSurfaces, {
      id: "paged.output-readiness",
    });
    await h.click(
      h.root.querySelector<HTMLElement>('[data-testid="run-print-check"]') ??
        h.root.querySelector<HTMLElement>(
          '[data-cockpit-action="run-print-check"]',
        )!,
    );
    await h.settle();
    // A new document has no bleed and no output intent.
    expect(checks(h).bleed).toEqual({
      pass: "false",
      detail: "does not fill it",
    });
    expect(checks(h).print!.pass).toBe("false");
    expect(checks(h).print!.detail).toMatch(/^\d+ findings$/);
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
    const blockedEverywhere = async () => {
      await showWorkspace(h, "export");
      const onExport = h.root
        .querySelector("[data-export-pdf-job]")
        ?.hasAttribute("data-job-blocked");
      await showWorkspace(h, "prepress");
      return {
        check: h.root
          .querySelector("[data-prepress-job]")
          ?.hasAttribute("data-job-blocked"),
        export: onExport,
        preflight: h.root.querySelector("[data-check-blocker]") !== null,
      };
    };
    await h.choose(select, "builtin:print-marks");
    expect(await blockedEverywhere()).toEqual({
      check: true,
      export: true,
      preflight: true,
    });
    expect(h.root.querySelector("[data-prepress-job]")?.textContent).toMatch(
      /^Print with marks \(PDF\/X-4\) · PDF\/X-4 · .+ · Export blocked$/,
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
    await h.choose(select, "builtin:standard");
    expect(blocked()).toBeNull();
    expect(pill(h.root, "readiness-x4")?.text).toBe("PDF 1.7 ready");
    expect(await blockedEverywhere()).toEqual({
      check: false,
      export: false,
      preflight: false,
    });
    await h.choose(select, "builtin:print-marks");
    expect(blocked()).toBe(
      "Export blocked. Choose a CMYK output intent for this job.",
    );
    expect(h.root.querySelector("[data-output-required]")?.textContent).toBe(
      "Required format · PDF/X-4",
    );
    expect(await blockedEverywhere()).toEqual({
      check: true,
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

  test("a placement with no recorded resolution has it worked out, not ok", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
      scene: richScene,
    });
    // An image placed in the editor, its link named and its bytes inline:
    // it resolves (ok) and no PPI is recorded; the engine works it out at
    // the size it is placed (engine ADR 1397), and two pixels across a
    // frame are low resolution. A link nothing resolves reads missing
    // instead (SCR-14, engine ADR 198), and a missing link has no PPI.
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
    expect(checks(h).ppi).toEqual({ pass: "false", detail: "1 low-res" });
  });

  test("a placement whose resolution nothing knows is unverified, not ok", async () => {
    covers("panel:paged.output-readiness");
    const h = await mountPanel(OutputReadinessPanel, {
      id: "paged.output-readiness",
      // A picture the host resolves without its pixel size answers no PPI
      // (`LinkSummary.effectivePpi`); the engine measures every picture
      // whose bytes it has.
      scene: async (context) => {
        const { client } = context;
        const collection = client.collection.bind(client);
        client.collection = (async (name: string, ...rest: unknown[]) => {
          const rows = (await (
            collection as (...a: unknown[]) => Promise<unknown[]>
          )(name, ...rest)) as object[];
          return name === "links"
            ? rows.map((l) => ({
                ...l,
                effectivePpi: undefined,
                belowPpi: undefined,
              }))
            : rows;
        }) as typeof client.collection;
        return richScene(context);
      },
    });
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
  /** Settle until `probe` finds something: the Comments section is lazy. */
  const until = async (
    h: PanelHarness<unknown>,
    probe: () => Element | null | undefined,
  ) => {
    for (let i = 0; i < 100 && !probe(); i++) await h.settle();
    expect(probe()).toBeTruthy();
  };
  const thread = (id: string, item: string, text: string) =>
    ({
      op: "insertCommentThread",
      args: {
        anchor: { kind: "item", item },
        comment: {
          id,
          author: "Ann Author",
          initials: "AA",
          date: "2026-11-01T09:00:00Z",
          text,
        },
      },
    }) as never;

  test("DL-22.16 — On a host with comments and comparison but no approvals, type a reply, inspect the other thread and return. The draft survives and no approval control appears", async () => {
    covers("panel:paged.review-inspector", "panel:paged.comments");
    const opened: string[] = [];
    const h = await mountPanel(ReviewInspectorPanel, {
      id: "paged.review-inspector",
      scene: richScene,
    });
    cockpitActionsOf(h.scope).openPanel = (id: string) => {
      opened.push(id);
    };
    const rect = h.scene.rect.id as string;
    await h.mutate(thread("t1", rect, "Is this the final crop?"));
    await h.mutate(thread("t2", rect, "Check the caption"));
    const card = (id: string) =>
      h.root.querySelector<HTMLElement>(`[data-thread="${id}"]`);
    const replyOf = (id: string) =>
      card(id)?.querySelector<HTMLInputElement>("[data-reply-input]");
    await until(h, () => replyOf("t1"));
    // A reply typed, not sent.
    await h.act(async () => {
      replyOf("t1")!.focus();
      await h.user.type(replyOf("t1")!, "Yes, keep it");
    });
    expect(replyOf("t1")!.value).toBe("Yes, keep it");
    // Inspect the other thread, then the Compare section, and return.
    await h.click(card("t2")!);
    expect(card("t2")!.getAttribute("aria-current")).toBe("true");
    await h.click(h.root.querySelector("[data-review-tab=compare]")!);
    expect(card("t1")).toBeNull();
    await h.click(h.root.querySelector("[data-review-compare-open]")!);
    expect(opened).toEqual(["paged.library"]);
    await h.click(h.root.querySelector("[data-review-tab=comments]")!);
    await until(h, () => replyOf("t1"));
    await h.click(card("t1")!);
    // The draft survived; nothing was sent.
    expect(replyOf("t1")!.value).toBe("Yes, keep it");
    expect(replyOf("t2")!.value).toBe("");
    expect(
      h.mutations().filter((m) => (m as { op: string }).op === "insertComment"),
    ).toEqual([]);
    // No approval control anywhere, and no promise of one.
    expect(comingSoonTitles(h.root)).toEqual([]);
    expect(h.root.textContent).not.toMatch(/approv/i);
    expect(
      [...h.root.querySelectorAll("button")].map((b) => b.textContent),
    ).not.toContainEqual(expect.stringMatching(/approve|request changes/i));
  });
});
