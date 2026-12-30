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

// The document's import report (the brief's 22.04, "Check → Import"), over
// the real engine: dated, the missing links grouped by file with a row per
// placement that goes there, the current link status apart from the
// record, and a cleared report that a reopened publication still names as
// cleared, never as a clean import.

import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import { fileNameOf } from "@paged-media/panel-kit";
import { covers } from "@paged-media/test-kit";

import { recordDocumentImport } from "../../src/panels/review/compatibility-report-store";
import { importRecordOfMeta } from "../../src/panels/review/import-record";
import { ImportReportPanel } from "../../src/panels/review/import-report-panel";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

const FOLD = "file:///press/paper-fold.tif";
const COVER = "file:///press/cover%20photo.tif";
const NAMES = ["Fold detail", "Studio opening", "Materials index"];

interface IssueScene {
  /** The three frames that place paper-fold.tif, on pages 1, 2 and 3. */
  folds: ElementId[];
}

/** Three pages; paper-fold.tif placed once on each, cover photo.tif once on
 *  the first. Neither file is there. */
const issueScene: SceneBuilder<IssueScene> = async ({ client }) => {
  await apply(client, { op: "insertPage", args: {} } as Mutation);
  await apply(client, { op: "insertPage", args: {} } as Mutation);
  const pages = (await client.collection("pages")) as Array<{
    selfId: string;
  }>;
  const frame = async (pageId: string, top: number, uri: string) => {
    const id = (
      await apply(client, {
        op: "insertFrame",
        args: { pageId, bounds: [top, 72, top + 120, 240] },
      } as Mutation)
    ).createdId!;
    await apply(client, {
      op: "placeImage",
      args: { elementId: String(id.id), uri },
    } as Mutation);
    return id;
  };
  const folds: ElementId[] = [];
  for (const [i, page] of pages.slice(0, 3).entries()) {
    const id = await frame(page.selfId, 72, FOLD);
    await apply(client, {
      op: "set",
      args: {
        address: `${id.kind}:${String(id.id)}`,
        path: "itemName",
        value: { type: "text", value: NAMES[i] },
      },
    } as unknown as Mutation);
    folds.push(id);
  }
  await frame(pages[0]!.selfId, 300, COVER);
  return { folds };
};

const text = (el: Element | null | undefined) => el?.textContent ?? "";

describe("Compatibility report: the document's import", () => {
  test("DL-22.04 — visiting all three placements of one missing file, clearing the report and reopening the publication says the report was cleared, never a clean import", async () => {
    covers("panel:paged.import-report");
    const h = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
      scene: issueScene,
    });
    // The open records the import (as `useDocumentReports` does on load).
    await h.act(() =>
      recordDocumentImport(h.scope, "Issue 04.idml", [], h.client),
    );
    const card = h.root.querySelector("[data-import-report]")!;
    expect(text(card.querySelector("[data-import-report-checked]"))).toMatch(
      /^Checked on import · /,
    );
    expect(text(card.querySelector("[data-import-report-summary]"))).toBe(
      "2 missing links.",
    );
    // The file with the most placements leads, with its pages.
    const fold = card.querySelector(
      '[data-import-report-file="paper-fold.tif"]',
    )!;
    expect(text(fold.firstElementChild)).toBe(
      "paper-fold.tif · 3 placements on pages 1, 2 and 3",
    );
    const rows = [
      ...fold.querySelectorAll<HTMLElement>("[data-import-report-placement]"),
    ];
    expect(rows.map(text)).toEqual([
      "Fold detail · p. 1",
      "Studio opening · p. 2",
      "Materials index · p. 3",
    ]);
    // Each placement goes there: it is selected.
    for (const [i, row] of rows.entries()) {
      await h.user.click(row);
      await h.settle();
      expect(h.paged.selection.elementSelection).toEqual([h.scene.folds[i]!]);
    }
    // The other file waits behind its disclosure.
    const other = card.querySelector<HTMLElement>(
      "[data-import-report-other-files]",
    )!;
    expect(text(other)).toBe("Other missing links · 1 file");
    expect(
      card.querySelector('[data-import-report-file="cover photo.tif"]'),
    ).toBeNull();
    await h.user.click(other);
    expect(
      card.querySelector('[data-import-report-file="cover photo.tif"]'),
    ).not.toBeNull();

    // Placements: what the links are now, apart from the dated record.
    await h.user.click(
      card.querySelector('[data-import-report-tab="placements"]')!,
    );
    await h.settle();
    const now = [...card.querySelectorAll("[data-import-report-now]")];
    expect(now.map((n) => n.getAttribute("data-import-report-now"))).toEqual([
      "missing",
      "missing",
      "missing",
      "missing",
    ]);
    expect(card.querySelector("[data-import-report-summary]")).toBeNull();

    // Clear: one undoable write onto the document.
    await h.user.click(card.querySelector("[data-import-report-clear]")!);
    await h.settle();
    const cleared = h.root.querySelector("[data-import-report-cleared]")!;
    expect(text(cleared)).toMatch(/^Report cleared · /);
    expect(h.root.querySelector("[data-import-report]")).toBeNull();
    const record = importRecordOfMeta(await h.client.documentMeta());
    expect(record).toMatchObject({
      name: "Issue 04.idml",
      missingLinks: 2,
      missingFonts: 0,
      losses: 0,
    });
    expect(record!.clearedAt).toBeGreaterThanOrEqual(record!.importedAt);

    // Save, close and reopen the publication.
    const saved = await h.client.exportPaged();
    unmountAll();
    const again = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
      document: saved,
    });
    await again.act(() =>
      recordDocumentImport(again.scope, "Issue 04.paged", [], again.client),
    );
    await again.settle();
    const reopened = again.root.querySelector("[data-import-report-cleared]")!;
    expect(text(reopened)).toMatch(/^Report cleared · /);
    expect(text(reopened)).toContain(
      "The report of Issue 04.idml, checked on import on ",
    );
    expect(text(reopened)).toContain("Paged has not checked the import again.");
    expect(text(reopened)).toContain("It listed: 2 missing links.");
    // Never a clean import, and not "no report" either.
    expect(again.root.textContent).not.toMatch(
      /nothing was (lost|left out)|No report/i,
    );
    expect(again.root.querySelector("[data-import-report-empty]")).toBeNull();
  });

  test("undoing Clear brings the dated report back", async () => {
    covers("panel:paged.import-report");
    const h = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
      scene: issueScene,
    });
    await h.act(() =>
      recordDocumentImport(h.scope, "Issue 04.idml", [], h.client),
    );
    await h.user.click(h.root.querySelector("[data-import-report-clear]")!);
    await h.settle();
    expect(h.root.querySelector("[data-import-report-cleared]")).not.toBeNull();
    await h.act(() => h.client.undo());
    await h.settle();
    expect(h.root.querySelector("[data-import-report-cleared]")).toBeNull();
    expect(text(h.root.querySelector("[data-import-report-summary]"))).toBe(
      "2 missing links.",
    );
  });

  test("a .paged that opened whole has no import report", async () => {
    const h = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
      scene: issueScene,
    });
    await h.act(() =>
      recordDocumentImport(h.scope, "Issue 04.paged", [], h.client),
    );
    expect(h.root.querySelector("[data-import-report]")).toBeNull();
    expect(text(h.root.querySelector("[data-import-report-empty]"))).toMatch(
      /^No report\./,
    );
  });

  test("links that could not be read at import are said, never taken for found", async () => {
    const h = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
    });
    const failing = {
      collection: () => Promise.reject(new Error("worker gone")),
      sceneTree: () => Promise.reject(new Error("worker gone")),
      elementGeometry: () => Promise.reject(new Error("worker gone")),
    } as unknown as Parameters<typeof recordDocumentImport>[3];
    await h.act(() =>
      recordDocumentImport(h.scope, "Issue 04.idml", [], failing),
    );
    const card = h.root.querySelector("[data-import-report]")!;
    expect(text(card.querySelector("[data-import-report-summary]"))).toBe(
      "Nothing was left out of this import.",
    );
    expect(text(card.querySelector("[data-import-report-unread]"))).toBe(
      "The links and fonts could not be read when the file opened: Links shows what they are now.",
    );
    expect(card.textContent).not.toContain("every link and font was found");
  });

  test("a link's file name is its last segment, decoded", () => {
    expect(fileNameOf(COVER)).toBe("cover photo.tif");
    expect(fileNameOf("C:\\press\\fold.tif")).toBe("fold.tif");
  });
});
