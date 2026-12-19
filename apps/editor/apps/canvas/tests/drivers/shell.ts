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

// THE SHELL DIMENSION (plan W0.5, editor ADR 1251). Until the flip a
// spec built on the drivers runs on both shells, as two Playwright
// projects: `chromium` mounts the legacy cockpit (the default), and
// `chromium-direct` the Direct Layout shell, through the user's own
// switch (Edit ▸ Settings ▸ "Direct Layout workspace (preview)", stored
// on in the project's storage state, which a test build honours). The
// specs that run on both are listed in playwright.config.ts
// (`BOTH_SHELLS`).
//
// A spec reads which shell it runs on with `shell()`. It should rarely
// need to: the drivers find the same part on either shell. Two marks
// remain, and CL-3 deletes both with the cockpit:
//
//   · `legacyOnly(test, why)`: a test about a part of the cockpit that
//     Direct Layout has no counterpart for (the panel rail's launcher,
//     the per-mode toolbar pills). It is skipped on the direct shell and
//     deleted with the cockpit. `legacyOnly(test, why, step)` marks one
//     step of a test that otherwise runs on both: the step runs on the
//     cockpit alone.
//   · `failsOnDirect(test, since, why)`: a test the direct shell does not
//     pass yet, a gap in that shell; it is expected to fail there (a pass
//     turns the run red, so the mark leaves when the gap closes).
//
// The cockpit's own parts that a legacy-only test reaches (the panel
// rail, the mode switcher) are found here, by role and name, so that no
// spec spells them: `cockpit.panelRail`, `cockpit.panelRailItem`,
// `cockpit.modeBar`.

import {
  expect,
  test as base,
  type Locator,
  type TestType,
} from "@playwright/test";

import { scopeOf, type Target } from "./scope";

export type Shell = "legacy" | "direct";

/** Where the Settings switch is stored (packages/shell layout/direct/
 *  flag.ts), for the project that starts the Direct Layout shell. */
export const DIRECT_LAYOUT_SETTING = "paged.workspace.directLayout";

/** The shell this test runs on: its project's `shell` metadata. */
export function shell(): Shell {
  try {
    return base.info().project.metadata?.shell === "direct"
      ? "direct"
      : "legacy";
  } catch {
    // Outside a test (a describe block being collected): the default.
    return "legacy";
  }
}

/** The editors in `page` (a page, a frame) are laid out by this test's
 *  shell. For a spec that opens a page of its own: an embedded editor
 *  takes the workspace from its host, so a host page that does not pass
 *  the switch on would be tested in the other one. */
export async function expectShell(page: {
  locator(selector: string): Locator;
}): Promise<void> {
  const bodies = page.locator("[data-shell-body]");
  await expect(bodies.first()).toBeAttached();
  for (const body of await bodies.all())
    await expect(body).toHaveAttribute(
      "data-shell-body",
      shell() === "direct" ? "direct" : "cockpit",
    );
}

/** Whether a call runs inside a test (or its hooks), where a modifier
 *  takes a boolean, rather than in a describe block, where it takes a
 *  callback. */
function inTest(): boolean {
  try {
    base.info();
    return true;
  } catch {
    return false;
  }
}

// Any spec's `test` object, whatever fixtures it carries: the marks need
// none of them.
type AnyTest = TestType<any, any>;

/** Mark the calling test, or every test of the calling describe block, as
 *  a test of the legacy cockpit alone: skipped on the Direct Layout shell.
 *  `why` names the cockpit part that has no Direct Layout counterpart.
 *  With `step`, only that step is the cockpit's: it runs, as a test step,
 *  on the legacy shell, and the rest of the test runs on both. */
export function legacyOnly(test: AnyTest, why: string): void;
export function legacyOnly(
  test: AnyTest,
  why: string,
  step: () => Promise<void>,
): Promise<void>;
export function legacyOnly(
  test: AnyTest,
  why: string,
  step?: () => Promise<void>,
): void | Promise<void> {
  const reason = `legacy cockpit only (CL-3 deletes it): ${why}`;
  if (step) {
    return shell() === "legacy" ? test.step(reason, step) : Promise.resolve();
  }
  if (inTest()) test.skip(shell() === "direct", reason);
  else test.skip(() => shell() === "direct", reason);
}

/** Mark the calling test, or every test of the calling describe block, as
 *  failing on the Direct Layout shell since `since` (a date), for `why`:
 *  a gap in that shell, not in the spec. On the legacy shell it runs as
 *  ever. */
export function failsOnDirect(test: AnyTest, since: string, why: string): void {
  const reason = `the Direct Layout shell, since ${since}: ${why}`;
  if (inTest()) test.fail(shell() === "direct", reason);
  else test.fail(() => shell() === "direct", reason);
}

/** The legacy cockpit's parts that Direct Layout has no counterpart for,
 *  for the tests `legacyOnly` marks. */
export const cockpit = {
  /** The panel rail: the `toolbar` "Panels" of panel launchers. */
  panelRail(target: Target): Locator {
    const { root, names } = scopeOf(target);
    return root.getByRole("toolbar", { name: names.panels, exact: true });
  },
  /** The panel rail's launcher titled `title` (pressed while its panel is
   *  the dock's active tab). */
  panelRailItem(target: Target, title: string): Locator {
    return cockpit
      .panelRail(target)
      .getByRole("button", { name: title, exact: true });
  },
  /** The bottom mode bar: the mode switcher's toolbar and the zoom
   *  cluster beside it. */
  modeBar(target: Target): Locator {
    const { root, names } = scopeOf(target);
    return root
      .getByRole("toolbar", { name: names.workflowModes, exact: true })
      .locator("xpath=..");
  },
};
