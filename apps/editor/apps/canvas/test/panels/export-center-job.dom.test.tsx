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

// The Export center as the output workspace (the brief's 21.03): the job
// last used leads — its name, standard, pages, what its check finds and
// the next action, Review issue while it finds something — then the
// formats grouped Publication, Assets and Source. Source offers a module's
// write-back (a workbook's .xlsx) only once a document of that kind was
// opened in this editor.

import { PDF_PROFILES } from "@paged-media/helpers";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { waitFor } from "@testing-library/react";

import {
  buildExportPdfCommand,
  createValueStore,
  ExportPdfDialog,
  openFile,
  readOutputJob,
  useEditContextStack,
  type PanelProps,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { ExportCenterPanel } from "../../src/panels/output/export-center-panel";
import {
  EXPORT_TARGETS,
  setSelectedExportTarget,
  shownTargets,
} from "../../src/panels/output/export-targets";
import { ExportInspectorPanel } from "../../src/panels/output/export-views";
import {
  noteModuleContexts,
  useOutputWatch,
} from "../../src/panels/output/export-center/sources";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { linksDocument } from "./support/cockpit";

// The output job starts from its defaults, whatever an earlier file stored.
beforeEach(() => localStorage.clear());
afterEach(unmountAll);

/** The mounted editor's editing contexts. */
const CONTEXTS: { current: ReturnType<typeof useEditContextStack> | null } = {
  current: null,
};

/** Whether the Export center is open (closed, then opened again). */
const CENTER = createValueStore(true);

/** The editor's export surfaces: the dialog File ▸ Export PDF… opens, the
 *  Export center Window opens, and the job's Export settings. */
function Editor(props: PanelProps) {
  useOutputWatch();
  const contexts = useEditContextStack();
  useLayoutEffect(() => {
    CONTEXTS.current = contexts;
  });
  const open = useSyncExternalStore(CENTER.subscribe, CENTER.get, CENTER.get);
  return (
    <>
      <ExportPdfDialog />
      {open && (
        <div data-test-center>
          <ExportCenterPanel />
        </div>
      )}
      <div data-test-settings>
        <ExportInspectorPanel {...props} />
      </div>
    </>
  );
}

type H = PanelHarness<unknown>;

const inCenter = <T extends Element = HTMLElement>(h: H, selector: string) =>
  h.root.querySelector<T & Element>(
    `[data-test-center] ${selector}`,
  ) as T | null;
const inSettings = <T extends Element = HTMLElement>(h: H, selector: string) =>
  h.root.querySelector<T & Element>(
    `[data-test-settings] ${selector}`,
  ) as T | null;
const q = <T extends Element = HTMLElement>(selector: string) =>
  document.body.querySelector<T & Element>(selector) as T | null;

/** The job card, as a user reads it. */
const card = (h: H) => ({
  name: inCenter(h, "[data-export-job-name]")?.textContent,
  findings: inCenter(h, "[data-export-job-findings]")?.getAttribute(
    "data-export-job-findings",
  ),
  issue: inCenter(h, "[data-export-job-issue]")?.textContent,
  next: [
    ...(inCenter(h, "[data-export-job-actions]")?.querySelectorAll(
      "[data-cockpit-action]",
    ) ?? []),
  ].map((b) => b.getAttribute("data-cockpit-action")),
});

/** A module that opens workbooks and writes them back, as paged.sheet
 *  does (its importer only records what it was given). */
function registerWorkbookModule(h: H): string[] {
  const opened: string[] = [];
  h.registries.importers.register({
    id: "media.paged.sheet.importer.xlsx",
    title: "Excel workbook",
    extensions: [".xlsx"],
    import: (file) => {
      opened.push(file.name);
    },
  });
  h.registries.exporters.register({
    id: "media.paged.sheet.exporter.xlsx",
    title: "Excel workbook",
    extension: ".xlsx",
    export: () => null,
  });
  return opened;
}

describe("Export center (paged.export-center)", () => {
  test("DL-21.03 — a print publication with no workbook: Window and File reopen Press edition with the same issue, workbook export is offered only once a workbook is opened, and production lists no future target", async () => {
    covers("panel:paged.export-center");
    covers("command:paged.file.exportPdf");
    // A production build lists the live targets only: no "Soon" rows.
    expect(shownTargets(false).every((target) => target.live)).toBe(true);
    expect(shownTargets(false).map((target) => target.id)).toEqual(
      EXPORT_TARGETS.filter((target) => target.live).map((target) => target.id),
    );
    CENTER.set(true);
    const h = await mountPanel(Editor, {
      id: "paged.export-center",
      document: linksDocument(),
      registries: (r) => r.commands.register(buildExportPdfCommand()),
    });
    let opened: string[] = [];
    await h.act(() => {
      opened = registerWorkbookModule(h);
    });

    // A print publication's job, saved as Press edition in its settings.
    await h.act(() => setSelectedExportTarget(h.scope, "pdf-x4"));
    await h.choose(
      inSettings(h, "[data-export-preset]")!,
      "builtin:print-marks",
    );
    await h.click(inSettings(h, "[data-export-preset-save]")!);
    await h.user.type(
      inSettings(h, "[data-export-preset-name]")!,
      "Press edition",
    );
    await h.click(inSettings(h, "[data-export-preset-confirm]")!);
    expect(readOutputJob(h.scope)).toMatchObject({
      preset: "user:Press edition",
      name: "Press edition",
    });

    // Last used: its name, standard and pages, the issue its check finds,
    // and Review issue as the next action (no export while it stands).
    const ISSUE =
      "PDF/X-4 needs an output intent profile and this document has none: load one in Color settings, or export PDF 1.7.";
    const lead = card(h);
    expect(lead).toEqual({
      name: "Press edition · PDF/X-4 · all 2 pages",
      findings: "3",
      issue: ISSUE,
      next: ["export-job-review", "export-job-settings"],
    });
    // The other jobs follow, one line each.
    expect(
      [...h.root.querySelectorAll("[data-export-other-job]")].map((r) =>
        r.getAttribute("data-export-other-job"),
      ),
    ).toEqual(PDF_PROFILES.map((p) => `builtin:${p.name}`));

    // The groups, in order; Source offers no workbook while none is open.
    expect(
      [...h.root.querySelectorAll("[data-export-group]")].map((g) =>
        g.getAttribute("data-export-group"),
      ),
    ).toEqual(["publication", "assets", "source"]);
    expect(inCenter(h, "[data-export-no-sources]")).not.toBeNull();
    expect(inCenter(h, "[data-export-source]")).toBeNull();
    expect(h.root.textContent).not.toContain("Excel workbook");

    // Closed, and opened again (Window ▸ Export center): the same job and
    // the same issue.
    await h.act(() => CENTER.set(false));
    expect(inCenter(h, "[data-export-job]")).toBeNull();
    await h.act(() => CENTER.set(true));
    expect(card(h)).toEqual(lead);

    // File ▸ Export PDF…: the dialog opens on Press edition, with the issue.
    await h.act(() => h.registries.commands.invoke("paged.file.exportPdf"));
    await waitFor(() => expect(q("[data-export-confirm]")).not.toBeNull());
    const dialog = q("[role='dialog']") ?? document.body;
    const preset = [
      ...dialog.querySelectorAll<HTMLSelectElement>("[data-export-preset]"),
    ].find((el) => !el.closest("[data-test-settings]"))!;
    expect(preset.value).toBe("user:Press edition");
    expect(
      [...dialog.querySelectorAll("[data-export-check]")]
        .filter((el) => !el.closest("[data-test-settings]"))
        .map((el) => el.textContent),
    ).toContainEqual(expect.stringContaining(ISSUE));

    // A workbook opened through its module: Source offers its write-back.
    await h.act(() =>
      openFile(h.paged, new File([new Uint8Array([80, 75])], "Budget.xlsx"), {
        setStatus: () => undefined,
        pushWarning: () => undefined,
      }),
    );
    expect(opened).toEqual(["Budget.xlsx"]);
    expect(inCenter(h, "[data-export-no-sources]")).toBeNull();
    expect(
      inCenter(h, '[data-export-source="media.paged.sheet.exporter.xlsx"]')
        ?.textContent,
    ).toContain("Excel workbook");
  });

  test("Source offers a module's write-back for a placed file, and once its own editing context was entered or is the document's; another module's context offers nothing", async () => {
    covers("panel:paged.export-center");
    CENTER.set(true);
    const SOURCE = '[data-export-source="media.paged.sheet.exporter.xlsx"]';
    // A file its importer is given directly, as placing a picture does.
    const placed = await mountPanel(Editor, {
      id: "paged.export-center",
      document: linksDocument(),
    });
    await placed.act(() => void registerWorkbookModule(placed));
    expect(inCenter(placed, SOURCE)).toBeNull();
    await placed.act(() =>
      placed.registries.importers.resolve("Budget.xlsx")!.import({
        name: "Budget.xlsx",
        bytes: new Uint8Array([80, 75]),
        mimeType: "",
      }),
    );
    expect(inCenter(placed, SOURCE)).not.toBeNull();
    unmountAll();

    // A workbook the publication already holds: nothing is imported, its
    // context is entered.
    const reopened = async () => {
      const h = await mountPanel(Editor, {
        id: "paged.export-center",
        document: linksDocument(),
      });
      await h.act(() => {
        for (const [id, type] of [
          ["media.paged.sheet", "sheet"],
          ["media.paged.draw", "vectorGraphic"],
        ])
          noteModuleContexts(h.scope, {
            id,
            contributes: { editContexts: [{ type }] },
          });
        registerWorkbookModule(h);
      });
      expect(inCenter(h, SOURCE)).toBeNull();
      return h;
    };
    const held = await reopened();
    const enter = (type: string) =>
      held.act(
        () =>
          void CONTEXTS.current!.enter(
            { type, entry: "doubleClick", matches: () => true },
            { kind: "rectangle", id: "u1" },
          ),
      );
    await enter("vectorGraphic");
    expect(inCenter(held, SOURCE)).toBeNull();
    await enter("sheet");
    expect(inCenter(held, SOURCE)).not.toBeNull();
    unmountAll();

    // The whole publication is the module's, as a reopened deck is.
    const whole = await reopened();
    await whole.act(
      () =>
        void whole.registries.documentContext.set("media.paged.sheet", "sheet"),
    );
    expect(inCenter(whole, SOURCE)).not.toBeNull();
  });

  test("Review issue opens what fixes the issue", async () => {
    covers("panel:paged.export-center");
    CENTER.set(true);
    const h = await mountPanel(Editor, {
      id: "paged.export-center",
      document: linksDocument(),
    });
    // The first issue is the missing output intent: Publication setup's
    // Color section fixes it (Direct Layout 19.04).
    const shown = h.spyCommand("paged.file.publicationSetup");
    await h.act(() => setSelectedExportTarget(h.scope, "pdf-x4"));
    await h.choose(
      inSettings(h, "[data-export-preset]")!,
      "builtin:print-marks",
    );
    await h.click(inCenter(h, '[data-cockpit-action="export-job-review"]')!);
    expect(shown).toEqual([{ section: "color" }]);
  });

  test("a job its check finds nothing in exports next: Export… opens the dialog", async () => {
    covers("panel:paged.export-center");
    CENTER.set(true);
    const h = await mountPanel(Editor, { id: "paged.export-center" });
    await h.settle();
    expect(card(h).findings).toBe("0");
    expect(card(h).next).toEqual(["export-job-export", "export-job-settings"]);
    await h.click(inCenter(h, '[data-cockpit-action="export-job-export"]')!);
    await waitFor(() => expect(q("[data-export-confirm]")).not.toBeNull());
  });
});
