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

// Export settings (paged.export-inspector) is the Export PDF dialog's own
// form for the output job (the brief's 21.04): one job, edited in either
// place. A choice confirmed in the dialog is what the output workspace
// shows when it is opened again: the form, the preview and the file line.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useSyncExternalStore } from "react";
import { waitFor } from "@testing-library/react";

import type { Mutation } from "@paged-media/client";
import {
  createValueStore,
  ExportPdfDialog,
  notifyExportPdfDialog,
  readOutputJob,
  setOutputJob,
  type PanelProps,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { ExportCenterPanel } from "../../src/panels/output/export-center-panel";
import { setSelectedExportTarget } from "../../src/panels/output/export-targets";
import { ExportInspectorPanel } from "../../src/panels/output/export-views";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";
import { captureDownloads } from "./support/cockpit";

// The output job starts from its defaults, whatever an earlier file stored.
beforeEach(() => localStorage.clear());
let capture: ReturnType<typeof captureDownloads> | null = null;
afterEach(() => {
  capture?.restore();
  capture = null;
  unmountAll();
});

/** Ninety-six pages. */
const pages96: SceneBuilder<{ pageCount: number }> = async ({
  client,
  handle,
}) => {
  let last = handle.pageIds[0]!;
  for (let i = 1; i < 96; i += 1) {
    await apply(client, {
      op: "insertPage",
      args: { afterPageId: last, masterId: null },
    } as Mutation);
    const all = (await client.collection("pages")) as Array<{
      selfId: string;
    }>;
    last = all[all.length - 1]!.selfId;
  }
  return { pageCount: (await client.collection("pages")).length };
};

/** Whether the output workspace is open (it is closed, then opened again). */
const WORKSPACE = createValueStore(false);

/** The dialog where the shell mounts it, and the output workspace's
 *  Export center and Export settings when it is open. */
function Editor(props: PanelProps) {
  const open = useSyncExternalStore(
    WORKSPACE.subscribe,
    WORKSPACE.get,
    WORKSPACE.get,
  );
  return (
    <>
      <ExportPdfDialog />
      {open && (
        <div data-test-workspace>
          <ExportCenterPanel {...props} />
          <ExportInspectorPanel {...props} />
        </div>
      )}
    </>
  );
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.body.querySelector<T & Element>(selector) as T | null;
const inWorkspace = <T extends Element = HTMLElement>(selector: string) =>
  q<T>(`[data-test-workspace] [data-export-inspector-panel] ${selector}`);

describe("Export settings (paged.export-inspector)", () => {
  test("DL-21.04 — Change Current page to All 96 pages in the dialog and confirm. Reopen from the output workspace and verify the same range in the form, preview and download summary", async () => {
    covers("panel:paged.export-inspector");
    covers("command:paged.file.exportPdf");
    WORKSPACE.set(false);
    capture = captureDownloads();
    const h = await mountPanel(Editor, {
      id: "test.export-settings",
      scene: pages96,
    });
    expect(h.scene.pageCount).toBe(96);
    // The job starts on the current page.
    await h.act(() =>
      setOutputJob(h.scope, {
        preset: "custom",
        name: null,
        form: { ...readOutputJob(h.scope).form, pageScope: "current" },
      }),
    );

    // The dialog: Current page is the choice; All 96 pages replaces it.
    await h.act(() => notifyExportPdfDialog(h.scope, "open"));
    await waitFor(() => expect(q("[data-export-confirm]")).not.toBeNull());
    const option = (value: string) =>
      q(`[data-export-page-scope-option="${value}"]`)!;
    expect(option("current").getAttribute("aria-pressed")).toBe("true");
    // The dialog's All option counts the pages: "All (96)".
    expect(option("all").textContent).toBe("All (96)");
    await h.click(option("all"));
    expect(option("all").getAttribute("aria-pressed")).toBe("true");
    await waitFor(() =>
      expect(q<HTMLButtonElement>("[data-export-confirm]")!.disabled).toBe(
        false,
      ),
    );
    await h.click(q("[data-export-confirm]")!);
    await waitFor(() => expect(capture!.downloads.length).toBe(1), {
      timeout: 60000,
    });
    expect(capture.downloads[0]!.name).toMatch(/\.pdf$/);
    expect(readOutputJob(h.scope).form.pageScope).toBe("all");

    // The output workspace, opened again on the job's settings.
    await h.act(() => setSelectedExportTarget(h.scope, "pdf-x4"));
    await h.act(() => WORKSPACE.set(true));
    await h.settle();

    // The form: All 96 pages is the choice.
    const all = inWorkspace('[data-export-page-scope-option="all"]')!;
    expect(all.textContent).toBe("All (96)");
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(
      inWorkspace('[data-export-page-scope-option="current"]')!.getAttribute(
        "aria-pressed",
      ),
    ).toBe("false");
    // The preview: the pages the PDF holds.
    expect(inWorkspace('[data-export-fact="pages"]')!.textContent).toContain(
      "all 96 pages",
    );
    // The download summary: the file and the same range.
    expect(inWorkspace("[data-export-download]")!.textContent).toBe(
      "document.pdf · all 96 pages",
    );
    // The Export center leads with the same job and range.
    expect(
      q("[data-test-workspace] [data-export-job-name]")!.textContent,
    ).toContain("all 96 pages");
  }, 120000);

  test("a change in Export settings is the dialog's next form", async () => {
    covers("panel:paged.export-inspector");
    WORKSPACE.set(true);
    const h = await mountPanel(Editor, { id: "test.export-settings" });
    await h.act(() => setSelectedExportTarget(h.scope, "pdf-x4"));
    await h.click(inWorkspace('[data-export-page-scope-option="current"]')!);
    expect(readOutputJob(h.scope).form.pageScope).toBe("current");
    await h.act(() => WORKSPACE.set(false));
    await h.act(() => notifyExportPdfDialog(h.scope, "open"));
    await waitFor(() => expect(q("[data-export-confirm]")).not.toBeNull());
    expect(
      q('[data-export-page-scope-option="current"]')!.getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    // Nothing was exported from the settings.
    expect(h.sent("exportPdf")).toEqual([]);
  });
});
