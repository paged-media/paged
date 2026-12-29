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

// The check results over the real engine (the check-result store,
// state/check-results.ts, and the surfaces that read it): a check
// describes one revision and one job. An edit or a change of the job's
// profile or pages retires a result at once; a reply that comes late —
// for an earlier revision, an earlier run or another job — never
// replaces a newer one; and a finding opens its page item.

import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import {
  activeCheckJob,
  beginCheckRun,
  readCheckView,
  readOutputJob,
  recordCheckRun,
  setOutputJob,
} from "@paged-media/shell";

import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action, activateProfile, pill } from "./support/cockpit";
import { CHECKS, OVERSET, checksDocument, withInter } from "./support/checks";
import {
  WorkspaceBar,
  barControl,
  showWorkspace,
} from "./support/workspace-bar";

// The output job's form is stored (the dialog's "Options as last used"):
// each test starts from the default job.
beforeEach(() => localStorage.clear());
afterEach(() => unmountAll());

type H = PanelHarness<unknown>;

async function mountPreflight(): Promise<H> {
  const h = await mountPanel(PreflightPanel, {
    id: "paged.preflight",
    document: checksDocument(),
  });
  await withInter(h);
  return h;
}

async function check(h: H): Promise<void> {
  await h.click(action(h.root, "run-validation"));
  await h.settle();
}

const status = (h: H) =>
  h.root
    .querySelector("[data-check-header]")!
    .getAttribute("data-check-status");
const checkedRevision = (h: H) =>
  Number(
    h.root
      .querySelector("[data-preflight-checked]")
      ?.getAttribute("data-preflight-checked"),
  );
const revision = (h: H) => h.client.documentRevision!.revision;
const findingCodes = (h: H) =>
  [...h.root.querySelectorAll("[data-preflight-finding]")].map((f) =>
    f.getAttribute("data-finding-code"),
  );

/** Set the job's form fields (its pages, its profile), as the dialog or a
 *  job switch does. */
async function changeJob(
  h: H,
  fields: Partial<ReturnType<typeof readOutputJob>["form"]>,
): Promise<void> {
  await h.act(() => {
    const job = readOutputJob(h.scope);
    setOutputJob(h.scope, { ...job, form: { ...job.form, ...fields } });
  });
}

describe("check results: stop-release R05", () => {
  test("DL-R05 — a clean check, an overset introduced while it completes, a profile and range change: stale at once, never cleared late, the failed page navigable @dl:DL-21.09", async () => {
    covers("panel:paged.preflight");
    const h = await mountPreflight();
    // A clean file, checked.
    await check(h);
    expect(pill(h.root, "validation-state")?.text).toBe("No findings");
    const clean = checkedRevision(h);

    // Check again, and introduce the overset while that check completes:
    // its export was begun on the clean revision.
    await h.act(async () => {
      action(h.root, "run-validation").click();
      await h.client.mutate(OVERSET);
    });
    await h.settle();
    // The late clean result describes the revision before the overset: it
    // cannot clear the new problem. The prior result reads stale.
    expect(revision(h)).toBeGreaterThan(clean);
    expect(checkedRevision(h)).toBe(clean);
    expect(status(h)).toBe("changed");
    expect(pill(h.root, "validation-state")?.text).toBe("Changed since check");
    expect(h.root.querySelector("[data-preflight-clean]")).toBeNull();
    expect(h.root.querySelector("[data-check-changed]")?.textContent).toBe(
      `The layout changed in revision ${revision(h)}. Recheck before exporting.`,
    );

    // The recheck finds the overset, on page 2, and the failed page is
    // navigable: Next issue selects the frame there.
    await check(h);
    expect(status(h)).toBe("current");
    expect(findingCodes(h).some((c) => c?.startsWith("overset"))).toBe(true);
    const finding = h.root.querySelector<HTMLElement>(
      "[data-preflight-finding][data-finding-code^='overset']",
    )!;
    expect(finding.getAttribute("data-finding-page")).toBe("1");
    await h.click(action(h.root, "next-issue"));
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([CHECKS.frame]);

    // Change the range: the result is about all pages, so it is stale at
    // once, its findings kept as previous.
    await changeJob(h, { pageScope: "range", pageFrom: "2", pageTo: "2" });
    expect(status(h)).toBe("changed");
    expect(pill(h.root, "validation-state")?.text).toBe("Changed since check");
    expect(
      h.root
        .querySelector("[data-check-changed]")
        ?.getAttribute("data-check-changed"),
    ).toBe("job");
    expect(h.root.querySelector("[data-preflight-previous]")).not.toBeNull();
    // Back to all pages: the result describes this job and revision again.
    await changeJob(h, { pageScope: "all" });
    expect(status(h)).toBe("current");
    // Change the profile: stale at once.
    await changeJob(h, { outputIntentProfile: "Another press" });
    expect(status(h)).toBe("changed");
    expect(pill(h.root, "validation-state")?.text).toBe("Changed since check");
  });
});

describe("check results: the stale state", () => {
  test("DL-S-stale — Changed since check with the last evaluated revision; Recheck against the current inputs; a late older reply never overwrites the current result", async () => {
    covers("panel:paged.preflight");
    const h = await mountPreflight();
    await check(h);
    const first = checkedRevision(h);
    // A run begun on this revision (an automation's, say) whose answer
    // comes late.
    const job = activeCheckJob(h.scope, "pdf")!;
    const older = beginCheckRun(h.scope, "pdf", job);
    // An edit: Changed since check, the revision last evaluated kept.
    await h.mutate({
      op: "insertText",
      args: { storyId: CHECKS.story, offset: 0, text: "Edited. " },
    } as never);
    await h.settle();
    expect(pill(h.root, "validation-state")?.text).toBe("Changed since check");
    expect(
      h.root.querySelector("[data-preflight-checked]")?.textContent,
    ).toMatch(new RegExp(`· Rev ${first}$`));
    // Recheck against the current inputs: the run under way checks the
    // revision before the edit, so it does not hold Recheck back.
    expect(action(h.root, "run-validation").textContent).toBe("Recheck");
    await check(h);
    expect(status(h)).toBe("current");
    const second = checkedRevision(h);
    expect(second).toBe(revision(h));
    expect(second).toBeGreaterThan(first);
    // The older run's reply, late: dropped, the current result stays.
    let landed = true;
    await act(() => {
      landed = recordCheckRun(h.scope, older, {
        findings: [
          {
            code: "late",
            severity: "error",
            message: "A late reply",
            pageIndex: 0,
          },
        ],
        diagnostics: [],
        revision: { docId: h.client.documentRevision!.docId, revision: first },
      });
    });
    await h.settle();
    expect(landed).toBe(false);
    expect(status(h)).toBe("current");
    expect(checkedRevision(h)).toBe(second);
    expect(findingCodes(h)).not.toContain("late");
    expect(readCheckView(h.scope, "pdf").result?.revision).toBe(second);
  });
});

describe("check results: the Check and Export bars share the job", () => {
  test("DL-09.71 — a press check with hidden lines on page 2: the findings count opens that frame, and the export summary identifies the same error", async () => {
    covers("panel:paged.preflight");
    const h = await mountPanel(WorkspaceBar, {
      id: "test.bars",
      document: checksDocument(),
      scene: async ({ client }) => activateProfile(client),
    });
    await withInter(h);
    await showWorkspace(h, "prepress");
    await h.act(() =>
      setOutputJob(h.scope, {
        preset: "builtin:print-marks",
        name: "Press edition",
        form: { ...readOutputJob(h.scope).form, standard: "pdfx4" },
      }),
    );
    await h.mutate(OVERSET);
    await h.settle();
    expect(h.root.querySelector("[data-prepress-job]")?.textContent).toBe(
      "Press edition · PDF/X-4 · All 2 pages",
    );
    await h.click(barControl(h, "check-run"));
    await h.settle();
    const count = barControl(h, "check-findings");
    expect(count.disabled).toBe(false);
    expect(count.textContent).toMatch(/^1 (error|warning)/);
    await h.click(count);
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([CHECKS.frame]);
    await showWorkspace(h, "export");
    // The Export bar names the same job, and its Review issue the same
    // error, where Preflight finds it: the frame on page 2.
    expect(h.root.querySelector("[data-export-pdf-job]")?.textContent).toMatch(
      /^Press edition · PDF\/X-4 · All 2 pages · .+ · 1 finding$/,
    );
    const finding = readCheckView(h.scope, "pdf").result!.findings[0]!;
    expect(finding.item).toEqual(CHECKS.frame);
    expect(barControl(h, "export-review-issue").title).toBe(
      `Open Preflight at the first finding: ${finding.message} (${CHECKS.frameName}, p 2)`,
    );
  });
});

describe("check results: an outdated check on the bars", () => {
  test("DL-09.72 — after a successful check, a change of standard and a check forced to fail: neither bar presents the earlier pass as current, the earlier report keeps its revision, job and standard, and Retry checks again", async () => {
    covers("panel:paged.preflight");
    const h = await mountPanel(WorkspaceBar, {
      id: "test.bars",
      document: checksDocument(),
      scene: async ({ client }) => activateProfile(client),
    });
    await withInter(h);
    await showWorkspace(h, "prepress");
    await h.act(() =>
      setOutputJob(h.scope, {
        preset: "builtin:print-marks",
        name: "Press edition",
        form: { ...readOutputJob(h.scope).form, standard: "pdfx4" },
      }),
    );
    await h.settle();
    const state = () =>
      h.root
        .querySelector("[data-prepress-check]")!
        .getAttribute("data-prepress-check");
    const label = () =>
      h.root.querySelector("[data-prepress-check]")!.textContent;
    const basis = () =>
      h.root.querySelector("[data-check-basis]")?.textContent ?? null;
    /** What the Export workspace's bar says of the job; back to Check. */
    const summary = async () => {
      await showWorkspace(h, "export");
      const text = h.root.querySelector("[data-export-pdf-job]")!.textContent!;
      await showWorkspace(h, "prepress");
      return text;
    };

    // A check that passes.
    await h.click(barControl(h, "check-run"));
    await h.settle();
    expect(state()).toBe("current");
    const passed = readCheckView(h.scope, "pdf").result!;
    expect(passed.job.format).toBe("pdfx4");
    const passedLabel = label();
    expect(basis()).toBeNull();

    // The standard changes: the pass is the job's previous result, with
    // its revision, job, standard and pages.
    await changeJob(h, { standard: "pdf17" });
    await h.settle();
    expect(state()).toBe("changed");
    expect(label()).toBe("Changed since check");
    const earlier = `Last result: Checked revision ${passed.revision} · Press edition · PDF/X-4 · All 2 pages`;
    expect(basis()).toBe(earlier);
    expect(await summary()).toMatch(/ · Changed since check$/);

    // The next check fails: failure and Retry, never the earlier pass.
    const real = h.client.exportPdf.bind(h.client);
    let fail = true;
    h.client.exportPdf = ((...args: Parameters<typeof real>) =>
      fail
        ? Promise.reject(new Error("the renderer stopped"))
        : real(...args)) as typeof h.client.exportPdf;
    await h.click(barControl(h, "check-run"));
    await h.settle();
    expect(state()).toBe("failed");
    expect(label()).toBe("Check failed");
    expect(barControl(h, "check-run").textContent).toContain("Retry");
    expect(await summary()).toMatch(/ · Check failed$/);
    expect(label()).not.toBe(passedLabel);
    expect(basis()).toBe(earlier);
    expect(readCheckView(h.scope, "pdf").status).toBe("failed");

    // Retry, the renderer back: the new standard is checked and current.
    fail = false;
    await h.click(barControl(h, "check-run"));
    await h.settle();
    expect(state()).toBe("current");
    expect(readCheckView(h.scope, "pdf").result!.job.format).toBe("pdf17");
    expect(basis()).toBeNull();
  });
});
