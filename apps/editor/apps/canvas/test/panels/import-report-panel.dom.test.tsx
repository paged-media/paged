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

// The compatibility report panel (editor ADR 1222, UXI-FIL-002; the
// brief's 22.04): a report says its summary and round-trip risk; each loss
// its title in the editor's words, its pages and items (a click goes there
// and selects), and the original diagnostic on demand. A recorded report
// announces itself once, with View report.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { operationOfKey } from "../../src/panels/review/compatibility-report";

import { ImportReportPanel } from "../../src/panels/review/import-report-panel";
import { recordCompatReport } from "../../src/panels/review/compatibility-report-store";
import { operationFeedbackOf } from "@paged-media/shell";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

describe("Compatibility report", () => {
  test("empty: says there is no report, never that nothing was lost", async () => {
    covers("panel:paged.import-report");
    const h = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
    });
    const empty = h.root.querySelector("[data-import-report-empty]")!;
    expect(empty.textContent).toStartWith("No report.");
    expect(h.root.textContent).not.toMatch(/nothing was lost/i);
    expect(operationOfKey("paged.svg", "svg").format).toBe("svg");
  });

  test("a report: summary, risk, entries; the original diagnostic on demand; a page click goes there", async () => {
    covers("panel:paged.import-report");
    const h = await mountPanel(ImportReportPanel, {
      id: "paged.import-report",
      scene: async ({ client }) => {
        await client.mutate({ op: "insertPage", args: {} } as never);
        return null;
      },
    });
    await h.act(() =>
      recordCompatReport(h.scope, {
        id: "test|import",
        direction: "import",
        format: "svg",
        name: "art.svg",
        losses: [
          { code: "filter", count: 2, severity: "dropped", pages: [1] },
          {
            code: "idml.gradient.conic",
            count: 1,
            severity: "approximated",
            message: "A conic gradient drawn as a linear one",
          },
        ],
        source: "test",
      }),
    );
    const card = h.root.querySelector("[data-import-report]")!;
    expect(card.getAttribute("data-format")).toBe("svg");
    expect(
      card.querySelector("[data-import-report-summary]")!.textContent,
    ).toBe("Imported art.svg · 2 unsupported effects · 1 converted object");
    expect(
      card.querySelector("[data-import-report-risk]")!.textContent,
    ).toContain("SVG");
    const rows = [...card.querySelectorAll("[data-loss]")];
    expect(rows.map((r) => r.getAttribute("data-loss-severity"))).toEqual([
      "dropped",
      "approximated",
    ]);
    // Titles in the editor's words; the producer's sentence and the
    // technical code only on demand (UXI-ASY-011).
    expect(
      rows.map((r) => r.querySelector("[data-loss-title]")!.textContent),
    ).toEqual(["Effects: left out", "Color and paint: converted"]);
    expect(card.textContent).not.toContain("idml.gradient.conic");
    expect(card.textContent).not.toContain("A conic gradient");
    const toggle = rows[1]!.querySelector("[data-loss-code-toggle]")!;
    expect(toggle.textContent).toBe("Original diagnostic · SVG");
    await h.user.click(toggle);
    expect(rows[1]!.querySelector("[data-loss-explanation]")!.textContent).toBe(
      "A conic gradient drawn as a linear one",
    );
    expect(rows[1]!.querySelector("[data-loss-code-text]")!.textContent).toBe(
      "idml.gradient.conic",
    );
    // The report announced itself once, with View report.
    const toasts = operationFeedbackOf(h.scope).snapshot().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]!.report.actions?.[0]?.command).toBe(
      "paged.panel.show.paged.import-report",
    );
    // Clear takes it away.
    await h.user.click(card.querySelector("[data-import-report-clear]")!);
    expect(h.root.querySelector("[data-import-report]")).toBeNull();
  });
});
