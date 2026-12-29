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

// Preflight (paged.preflight; the brief's 21.09): "Check" runs the output
// job's real PDF export (bytes discarded) and lists the exporter's
// structured findings by severity, each opening its object or page; the
// header states the job, the pages checked, the run time and the revision;
// an edit or a change of the job retires the result at once, and a late
// result never replaces a newer one (the check-result store). The Links
// section lists the document's placed links.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import {
  activeCheckJob,
  beginCheckRun,
  readOutputJob,
  recordCheckRun,
  setCockpitPageNavigator,
  setOutputJob,
} from "@paged-media/shell";

import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action, linksDocument, pill } from "./support/cockpit";
import { CHECKS, OVERSET, checksDocument, withInter } from "./support/checks";

// The output job's form is stored ("Options as last used"): each test
// starts from the default job.
beforeEach(() => localStorage.clear());
afterEach(() => {
  unmountAll();
});

type H = PanelHarness<unknown>;

const mount = (document?: "none" | "blank" | Uint8Array) =>
  mountPanel(PreflightPanel, { id: "paged.preflight", document });

async function check(h: H) {
  const from = h.mark();
  await h.click(action(h.root, "run-validation"));
  await h.settle();
  return h.sent(undefined, from);
}

const findings = (h: H) => [
  ...h.root.querySelectorAll<HTMLButtonElement>("[data-preflight-finding]"),
];

const header = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-check-header]")!;

describe("Preflight: states", () => {
  test("no document: Check is disabled and the links ask for a document", async () => {
    covers("panel:paged.preflight");
    const h = await mount("none");
    expect(action(h.root, "run-validation").disabled).toBe(true);
    expect(h.root.textContent).toContain("Open a document to inspect links.");
    expect(pill(h.root, "validation-state")).toBeNull();
  });

  test("a blank page: Check is offered, nothing has run, no links", async () => {
    covers("panel:paged.preflight");
    const h = await mount();
    expect(action(h.root, "run-validation").disabled).toBe(false);
    expect(action(h.root, "run-validation").textContent).toBe("Check");
    expect(pill(h.root, "validation-state")).toBeNull();
    expect(header(h).getAttribute("data-check-status")).toBe("unchecked");
    expect(h.root.textContent).toContain("No placed links.");
  });

  test("the Links section lists each placed link by its host kind and file name", async () => {
    covers("panel:paged.preflight");
    const h = await mount(linksDocument());
    const rows = [...h.root.querySelectorAll("[data-preflight-link]")].map(
      (r) => r.textContent,
    );
    expect(rows).toEqual(["Rectanglelow-res-photo.jpg", "Rectanglecover.tif"]);
  });
});

describe("Preflight: Check", () => {
  test("runs the job's real export: the job's standard, its echo, one call per page", async () => {
    covers("panel:paged.preflight");
    const h = await mount(linksDocument());
    const sent = (await check(h)).filter((m) => m.kind.startsWith("export"));
    expect(sent.map((m) => m.kind)).toEqual([
      "exportPdfBegin",
      "exportPdfPage",
      "exportPdfPage",
      "exportPdfFinish",
    ]);
    const begin = sent[0]!.payload as {
      options: { standard: string };
      job: { kind: string; standard: string };
    };
    // The options as last used ask for PDF/X-4; a document with no output
    // intent meets PDF 1.7 (finding PN-305), and the check says so.
    expect(begin.options.standard).toBe("pdf17");
    expect(begin.job).toMatchObject({ kind: "pdf", standard: "pdf17" });
    expect(h.mutations()).toEqual([]);
  });

  test("a named job keeps its standard: a Press job checks PDF/X-4, never PDF 1.7 behind its back", async () => {
    covers("panel:paged.preflight");
    const h = await mount();
    await h.act(() =>
      setOutputJob(h.scope, {
        preset: "builtin:print-marks",
        name: "Press edition",
        form: { ...readOutputJob(h.scope).form, standard: "pdfx4" },
      }),
    );
    expect(h.root.querySelector("[data-check-job]")?.textContent).toBe(
      "Job · Press edition · PDF/X-4 · No output intent",
    );
    const sent = await check(h);
    // No output intent: the job is refused with its reason, no export runs.
    expect(sent.filter((m) => m.kind === "exportPdfBegin")).toEqual([]);
    expect(header(h).getAttribute("data-check-status")).toBe("failed");
    expect(pill(h.root, "validation-state")?.text).toBe("Check failed");
    expect(
      h.root.querySelector("[data-check-blocker='standard']"),
    ).not.toBeNull();
  });

  test("a clean document: No findings, the revision and the pages it checked", async () => {
    covers("panel:paged.preflight");
    const h = await mount();
    await check(h);
    expect(pill(h.root, "validation-state")).toEqual({
      text: "No findings",
      tone: "ok",
    });
    expect(h.root.querySelector("[data-preflight-clean]")?.textContent).toBe(
      "No findings. The job's checks pass at this revision.",
    );
    expect(h.root.querySelector("[data-check-pages]")?.textContent).toBe(
      "Pages checked · All 1 pages",
    );
    const revision = h.client.documentRevision!.revision;
    expect(
      h.root
        .querySelector("[data-preflight-checked]")
        ?.getAttribute("data-preflight-checked"),
    ).toBe(String(revision));
    expect(
      h.root.querySelector("[data-preflight-checked]")?.textContent,
    ).toMatch(new RegExp(`^Last run · \\d\\d:\\d\\d · Rev ${revision}$`));
  });

  test("missing links: two warnings, grouped, each naming its object and page", async () => {
    covers("panel:paged.preflight");
    const h = await mount(linksDocument());
    await check(h);
    expect(pill(h.root, "validation-state")).toEqual({
      text: "2 findings",
      tone: "warn",
    });
    expect(
      h.root.querySelector('[data-preflight-group="warnings"]')?.textContent,
    ).toBe("Warnings · 2");
    expect(h.root.querySelector('[data-preflight-group="errors"]')).toBeNull();
    expect(
      findings(h).map((f) => [
        f.getAttribute("data-finding-code"),
        f.getAttribute("data-finding-page"),
        f.querySelector("[data-finding-where]")?.textContent,
        f.disabled,
      ]),
    ).toEqual([
      ["image_link_missing", "0", "Rectangle, p 1Source · PDF export", false],
      ["image_link_missing", "0", "Rectangle, p 1Source · PDF export", false],
    ]);
    // The engine's code stays in the finding's details, never its words.
    expect(findings(h)[0]!.title).toContain("image_link_missing");
    expect(findings(h)[0]!.textContent).not.toContain("ulow");
  });

  test("a finding about no item goes to its page", async () => {
    covers("panel:paged.preflight");
    const h = await mount(linksDocument());
    const jumps: number[][] = [];
    setCockpitPageNavigator(h.scope, (pages) => jumps.push(pages));
    await check(h);
    const run = beginCheckRun(h.scope, "pdf", activeCheckJob(h.scope, "pdf")!);
    await h.act(() =>
      recordCheckRun(h.scope, run, {
        findings: [
          {
            code: "page_thing",
            severity: "warning",
            message: "Something on page 2",
            pageIndex: 1,
          },
        ],
        diagnostics: [],
      }),
    );
    await h.click(findings(h)[0]!);
    expect(jumps).toEqual([[1]]);
  });

  test("checking again replaces the findings, it does not add to them", async () => {
    covers("panel:paged.preflight");
    const h = await mount(linksDocument());
    await check(h);
    await check(h);
    expect(findings(h).length).toBe(2);
  });
});

describe("Preflight: findings", () => {
  // The links collection carries every placement's effective PPI (Health
  // and Output readiness count the low-res ones from it), yet the section
  // said those checks waited for the engine. Fixed: it runs the check.
  test("PN-302: Image resolution reports the effective-PPI check the links already carry, not a seam", async () => {
    covers("panel:paged.preflight");
    const h = await mount(linksDocument());
    const links = (await h.client.collection("links")) as Array<{
      effectivePpi: number | null;
    }>;
    expect(links.map((l) => l.effectivePpi)).toEqual([72, 300]);
    const section = [...h.root.querySelectorAll("button")].find(
      (b) => b.textContent === "Image resolution",
    )!;
    await h.click(section);
    expect(h.root.textContent).not.toContain(
      "Effective-PPI and bleed-coverage checks land with the engine's preflight accessors.",
    );
    // The check itself: the 72-ppi placement is the low one.
    expect(h.root.textContent).toContain("1 of 2 placed images below 150 ppi");
  });

  test("an overset story: the finding names its frame and page, and Next issue selects that frame", async () => {
    covers("panel:paged.preflight");
    const h = await mount(checksDocument());
    await withInter(h);
    await h.mutate(OVERSET);
    await check(h);
    const overset = findings(h).find((f) =>
      f.getAttribute("data-finding-code")?.startsWith("overset"),
    );
    expect(overset).toBeDefined();
    expect(overset!.getAttribute("data-finding-page")).toBe("1");
    expect(overset!.querySelector("[data-finding-where]")?.textContent).toBe(
      `${CHECKS.frameName}, p 2Source · PDF export`,
    );
    await h.click(action(h.root, "next-issue"));
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([CHECKS.frame]);
  });
});

describe("Preflight: a check describes one revision and one job", () => {
  test("an edit after a clean check reads Changed since check at once, with the revision; Recheck makes it current", async () => {
    covers("panel:paged.preflight");
    const h = await mount();
    await check(h);
    expect(pill(h.root, "validation-state")?.text).toBe("No findings");
    const checked = h.root
      .querySelector("[data-preflight-checked]")!
      .getAttribute("data-preflight-checked");
    await h.mutate({
      op: "createSwatch",
      args: {
        spec: {
          name: "Edit",
          space: "CMYK",
          value: [0, 0, 0, 0],
          model: "Process",
        },
      },
    } as never);
    await h.settle();
    // No new run: the clean claim is about the revision before the edit.
    expect(pill(h.root, "validation-state")).toEqual({
      text: "Changed since check",
      tone: "warn",
    });
    expect(h.root.querySelector("[data-preflight-clean]")).toBeNull();
    expect(h.root.querySelector("[data-preflight-stale]")).not.toBeNull();
    expect(
      h.root
        .querySelector("[data-preflight-checked]")!
        .getAttribute("data-preflight-checked"),
    ).toBe(checked);
    expect(h.root.querySelector("[data-check-changed]")?.textContent).toBe(
      `The layout changed in revision ${h.client.documentRevision!.revision}. Recheck before exporting.`,
    );
    expect(action(h.root, "run-validation").textContent).toBe("Recheck");
    await check(h);
    expect(pill(h.root, "validation-state")?.text).toBe("No findings");
    expect(h.root.querySelector("[data-preflight-stale]")).toBeNull();
  });
});

describe("Preflight: the print check", () => {
  const run = async (h: H) => {
    await h.click(action(h.root, "run-print-check"));
    await h.settle();
  };
  const codes = (h: H) =>
    findings(h).map((f) => f.getAttribute("data-finding-code"));

  test("no document: it cannot run", async () => {
    covers("panel:paged.preflight");
    const h = await mount("none");
    expect(action(h.root, "run-print-check").disabled).toBe(true);
  });

  test("the engine's print findings, worded here, opening their page; nothing is exported", async () => {
    covers("panel:paged.preflight");
    const h = await mount(checksDocument());
    const from = h.mark();
    await run(h);
    expect(
      h.sent(undefined, from).filter((m) => m.kind.startsWith("export")),
    ).toEqual([]);
    expect(h.mutations()).toEqual([]);
    expect(codes(h)).toContain("print.outputIntent");
    expect(codes(h)).toContain("print.bleed");
    expect(h.root.textContent).toContain(
      "No output intent is loaded; PSO Coated v3 is needed.",
    );
    expect(h.root.textContent).toContain(
      "The bleed is 0 mm; 3 mm is needed on every side.",
    );
    expect(
      h.root.querySelector("[data-print-check-spec]")?.textContent,
    ).toContain("PSO Coated v3: 3 mm bleed, 3 mm safety margin, 300 ppi");
    expect(h.root.querySelector("[data-print-check-ready]")).toBeNull();
    expect(h.root.querySelector("[data-print-check-earlier]")).toBeNull();
  });

  test("an edit marks the answer as earlier; checking again clears it", async () => {
    covers("panel:paged.preflight");
    const h = await mount(checksDocument());
    await withInter(h);
    await run(h);
    await h.act(() =>
      h.client.mutate({
        op: "insertText",
        args: { storyId: CHECKS.story, offset: 0, text: "More. " },
      }),
    );
    await h.settle();
    expect(h.root.querySelector("[data-print-check-earlier]")).not.toBeNull();
    await run(h);
    expect(h.root.querySelector("[data-print-check-earlier]")).toBeNull();
  });
});
