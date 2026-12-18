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

// The Check workspace (Direct Layout PN-2): it replaces Prepress. Its tabs
// are the panels that keep their own registrations: Overview, Findings,
// Rules, Plates, Inks and Import; a tab the editor does not offer is not
// there, and the mode that was Prepress is called Check.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { COCKPIT_MODES } from "../../src/app/cockpit-modes";
import { OUTPUT_PANELS } from "../../src/panels/output/contributions";
import { REVIEW_PANELS } from "../../src/panels/review/contributions";
import { COLOR_PANELS } from "../../src/panels/color/contributions";
import { showCheckTab } from "../../src/panels/output/check/check-workspace";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

const MEMBERS = [
  OUTPUT_PANELS.publicationHealth,
  OUTPUT_PANELS.preflight,
  OUTPUT_PANELS.contract,
  OUTPUT_PANELS.separations,
  COLOR_PANELS.inkManager,
  REVIEW_PANELS.importReport,
];

const tabs = (root: HTMLElement) =>
  [
    ...root.querySelectorAll<HTMLElement>(
      '[data-panel-family="check"] [role="tab"]',
    ),
  ].map((t) => [t.textContent, t.getAttribute("aria-selected")]);

async function mountCheck(members = MEMBERS) {
  return mountPanel(OUTPUT_PANELS.check, {
    registries: (r) => {
      for (const p of members) r.panels.register(p);
    },
  });
}

async function waitFor(
  h: Awaited<ReturnType<typeof mountCheck>>,
  ok: () => boolean,
) {
  for (let i = 0; i < 50 && !ok(); i++) {
    await h.settle();
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("Check workspace", () => {
  test("its tabs are the six panels, Overview first; it opens on Findings and a tab shows its panel in place", async () => {
    covers("panel:paged.check");
    const h = await mountCheck();
    await waitFor(
      h,
      () => h.root.querySelector('[data-panel-family="check"]') !== null,
    );
    expect(tabs(h.root)).toEqual([
      ["Overview", "false"],
      ["Findings", "true"],
      ["Rules", "false"],
      ["Plates", "false"],
      ["Inks", "false"],
      ["Import", "false"],
    ]);
    const shown = () =>
      h.root
        .querySelector("[data-check-workspace]")!
        .getAttribute("data-check-workspace");
    expect(shown()).toBe("paged.preflight");
    await h.click(
      h.root.querySelector('[data-family-member="paged.import-report"]')!,
    );
    expect(shown()).toBe("paged.import-report");
    await waitFor(
      h,
      () => h.root.querySelector("[data-import-report-panel]") !== null,
    );
    expect(
      h.root.querySelector('[data-panel-host="paged.import-report"]'),
    ).not.toBeNull();
    // Showing a tab opens nothing else: the workspace is one panel.
    expect(
      h.invoked().filter((i) => i.id.startsWith("paged.panel.show.")),
    ).toEqual([]);
    // A route can open the workspace on a tab.
    await h.act(() => showCheckTab(h.scope, "paged.preflight"));
    expect(shown()).toBe("paged.preflight");
  });

  test("a panel the editor does not offer has no tab, and the first offered one shows", async () => {
    covers("panel:paged.check");
    const h = await mountCheck([
      OUTPUT_PANELS.publicationHealth,
      REVIEW_PANELS.importReport,
    ]);
    await waitFor(
      h,
      () => h.root.querySelector('[data-panel-family="check"]') !== null,
    );
    expect(tabs(h.root)).toEqual([
      ["Overview", "true"],
      ["Import", "false"],
    ]);
  });

  test("the mode that was Prepress is the Check workspace, its old name an alias", () => {
    const mode = COCKPIT_MODES.find((m) => m.id === "prepress")!;
    expect(mode.title).toBe("Check");
    expect(mode.slots?.left).toBe("paged.check");
    expect(OUTPUT_PANELS.check.aliases).toContain("Prepress");
  });
});
