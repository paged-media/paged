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

// The swatch chooser's structure for assistive technology: an option may
// hold no control, so a chooser with a row's details and a group's drawer
// in it is a grid, each control in a cell of its own; one with swatches
// only stays a listbox. The keys are the same in both, and a control's own
// Enter and Space are the control's.

import { act, cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  ColorGroupSummary,
  SwatchSummary,
} from "@paged-media/client";

import {
  CanvasClientProvider,
  SwatchChooser,
  type SwatchChooserProps,
} from "@paged-media/shell";

afterEach(cleanup);

const client = {
  colorPreview: async () => null,
  gradientDetail: async () => null,
  subscribe: () => () => {},
} as unknown as CanvasClient;

const swatches = ["Ink", "Sea", "Sand"].map(
  (name) =>
    ({
      selfId: `Color/${name}`,
      name,
      kind: "process",
      space: "CMYK",
    }) as unknown as SwatchSummary,
);
const groups = [
  {
    selfId: "Group/Coast",
    name: "Coast",
    members: ["Color/Sea", "Color/Sand"],
  },
] as unknown as ColorGroupSummary[];

async function mount(props: Partial<SwatchChooserProps>) {
  const view = render(
    <CanvasClientProvider client={client}>
      <SwatchChooser view="list" swatches={swatches} {...props} />
    </CanvasClientProvider>,
  );
  await act(async () => {});
  const root = view.container.querySelector<HTMLElement>(
    "[data-swatch-chooser]",
  )!;
  return { root, user: userEvent.setup() };
}

/** The role every element of a role must sit in, and what each control
 *  (a button) sits in: what the accessibility tree is built from. */
const PARENT: Record<string, RegExp> = {
  row: /^(grid|rowgroup)$/,
  gridcell: /^row$/,
  rowgroup: /^grid$/,
  group: /^listbox$/,
  option: /^(listbox|group)$/,
};
function misplaced(root: HTMLElement): string[] {
  const found: string[] = [];
  const holder = (el: Element) => el.parentElement?.closest("[role]");
  for (const [role, parent] of Object.entries(PARENT))
    for (const el of root.querySelectorAll(`[role="${role}"]`))
      if (!parent.test(holder(el)?.getAttribute("role") ?? ""))
        found.push(`${role} in ${holder(el)?.getAttribute("role")}`);
  for (const b of root.querySelectorAll("button"))
    if (holder(b)?.getAttribute("role") !== "gridcell")
      found.push(`button in ${holder(b)?.getAttribute("role")}`);
  return found;
}

const withControls: Partial<SwatchChooserProps> = {
  groups,
  none: true,
  onSelect: () => {},
  rowEnd: (id) => <button type="button">Details of {id}</button>,
  groupEnd: (g) => <button type="button">Open {g.name}</button>,
};

describe("The swatch chooser's pattern", () => {
  test("with controls in it, it is a grid: every row in the grid, every control in a cell, no option around one", async () => {
    for (const view of ["list", "grid"] as const) {
      const { root } = await mount({ ...withControls, view });
      expect(root.getAttribute("role")).toBe("grid");
      expect(root.getAttribute("aria-multiselectable")).toBe("true");
      expect(root.querySelector('[role="option"]')).toBeNull();
      expect(root.querySelectorAll("button").length).toBeGreaterThan(1);
      expect(misplaced(root)).toEqual([]);
      cleanup();
    }
  });

  test("with swatches only it is a listbox of options; with nothing to list, neither", async () => {
    const only = await mount({ none: true });
    expect(only.root.getAttribute("role")).toBe("listbox");
    expect(only.root.querySelectorAll('[role="option"]')).toHaveLength(4);
    expect(misplaced(only.root)).toEqual([]);
    cleanup();
    const none = await mount({ ...withControls, none: false, query: "violet" });
    expect(none.root.getAttribute("role")).toBe("group");
  });

  test("the arrows, Home and End move the one tab stop over the rows, Enter applies and Space toggles; on a row's own control both are the control's", async () => {
    const picked: Array<string | null> = [];
    const toggled: string[] = [];
    const opened: string[] = [];
    const { root, user } = await mount({
      ...withControls,
      none: false,
      onPick: (id) => void picked.push(id),
      onSelect: (id, how) => void (how === "toggle" && toggled.push(id)),
      rowEnd: (id) => (
        <button type="button" onClick={() => void opened.push(id)}>
          Details
        </button>
      ),
    });
    const at = () =>
      document.activeElement?.getAttribute("data-chooser-option") ?? null;
    const stops = () =>
      [...root.querySelectorAll("[data-chooser-option]")]
        .filter((e) => (e as HTMLElement).tabIndex === 0)
        .map((e) => e.getAttribute("data-chooser-option"));
    // The group's members come first, then the swatches in no group.
    expect(stops()).toEqual(["Color/Sea"]);
    await act(async () =>
      root
        .querySelector<HTMLElement>('[data-chooser-option="Color/Sea"]')!
        .focus(),
    );
    await user.keyboard("{ArrowDown}");
    expect([at(), stops()]).toEqual(["Color/Sand", ["Color/Sand"]]);
    await user.keyboard("{End}");
    expect(at()).toBe("Color/Ink");
    await user.keyboard("{Home}{Enter}");
    expect(picked).toEqual(["Color/Sea"]);
    await user.keyboard(" ");
    expect(toggled).toEqual(["Color/Sea"]);

    await user.tab();
    expect(document.activeElement?.textContent).toBe("Details");
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(opened).toEqual(["Color/Sea", "Color/Sea"]);
    expect([picked, toggled]).toEqual([["Color/Sea"], ["Color/Sea"]]);
    // From the control the arrows go on over the rows.
    await user.keyboard("{ArrowDown}");
    expect(at()).toBe("Color/Sand");
  });
});
