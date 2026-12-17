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

// Menu states (components/ui/dropdown-menu.tsx; Direct Layout DL-11.36):
// one-of-many options, independent checkmarks and commands in one menu, a
// submenu the keyboard opens and leaves, type-ahead, and the shortcut
// column. The specimen is the Pages panel's View options.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { useState } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../src/components/ui/dropdown-menu";

afterEach(cleanup);

function ViewOptions() {
  const [display, setDisplay] = useState("thumbnails");
  const [size, setSize] = useState("medium");
  const [labels, setLabels] = useState(true);
  const [masters, setMasters] = useState(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger data-trigger="">View options</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Page display</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={display} onValueChange={setDisplay}>
          <DropdownMenuRadioItem value="thumbnails">
            Thumbnails
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="list">List</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={labels} onCheckedChange={setLabels}>
          Show page labels
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={masters}
          onCheckedChange={setMasters}
        >
          Show master markers
        </DropdownMenuCheckboxItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Thumbnail size</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={size} onValueChange={setSize}>
              <DropdownMenuRadioItem value="small">Small</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="medium">
                Medium
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="large">Large</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Page actions</DropdownMenuLabel>
        <DropdownMenuItem>
          Go to page…
          <DropdownMenuShortcut data-shortcut="">⌘J</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

async function settle() {
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}
const focused = () => document.activeElement as HTMLElement | null;
/** A key typed where the focus is. */
const press = async (key: string) => {
  await act(async () => {
    fireEvent.keyDown(focused() ?? document.body, { key });
  });
  await settle();
};
const item = (role: string, name: string) =>
  [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].find((el) =>
    el.textContent?.trim().startsWith(name),
  ) ?? null;
const checked = (role: string, name: string) =>
  item(role, name)?.getAttribute("aria-checked");

/** The dark theme's value of `--<name>` (styles/theme.css), as sRGB. */
function darkToken(name: string): [number, number, number] {
  const css = readFileSync(
    new URL("../../src/styles/theme.css", import.meta.url),
    "utf8",
  );
  const block = /\n\.dark \{([^}]*)\}/.exec(css)?.[1] ?? "";
  const m = new RegExp(
    `--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`,
  ).exec(block);
  if (!m) throw new Error(`no --${name} in the dark theme`);
  const [h, s, l] = [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
const luminance = (c: [number, number, number]) => {
  const lin = (v: number) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
};
/** WCAG contrast of `fg` at `alpha` over `bg`. */
function contrast(
  fg: [number, number, number],
  bg: [number, number, number],
  alpha: number,
): number {
  const mix = fg.map((v, i) => v * alpha + bg[i]! * (1 - alpha)) as [
    number,
    number,
    number,
  ];
  const [hi, lo] = [luminance(mix), luminance(bg)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("Menu states (DL-11.36)", () => {
  test("DL-11.36 — Thumbnail size opened and chosen from the keyboard, then page labels toggled: the thumbnail view stays selected, the submenu hands back to its item, and the shortcut column stays legible in dark mode", async () => {
    render(<ViewOptions />);
    const trigger = document.querySelector<HTMLElement>("[data-trigger]")!;

    // Open from the keyboard: the focus enters the menu.
    act(() => trigger.focus());
    await press("Enter");
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    // One-of-many, independent and command items are told apart.
    expect(item("menuitemradio", "Thumbnails")).not.toBeNull();
    expect(checked("menuitemradio", "Thumbnails")).toBe("true");
    expect(checked("menuitemradio", "List")).toBe("false");
    expect(checked("menuitemcheckbox", "Show page labels")).toBe("true");
    expect(checked("menuitemcheckbox", "Show master markers")).toBe("false");
    expect(item("menuitem", "Go to page")).not.toBeNull();

    // Type-ahead: "s" goes to Show page labels; two Downs to Thumbnail
    // size, whose submenu Right opens with the focus inside.
    await press("ArrowDown");
    await press("s");
    expect(focused()?.textContent).toContain("Show page labels");
    await press("ArrowDown");
    await press("ArrowDown");
    const sizeItem = item("menuitem", "Thumbnail size")!;
    expect(focused()).toBe(sizeItem);
    await press("ArrowRight");
    expect(sizeItem.getAttribute("aria-expanded")).toBe("true");
    expect(checked("menuitemradio", "Medium")).toBe("true");
    // Left closes the submenu and hands the focus back to its item.
    await press("ArrowLeft");
    expect(sizeItem.getAttribute("aria-expanded")).toBe("false");
    expect(focused()).toBe(sizeItem);

    // Choose Large.
    await press("ArrowRight");
    expect(item("menuitemradio", "Small")).not.toBeNull();
    while (!focused()?.textContent?.includes("Large")) await press("ArrowDown");
    await press("Enter");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(focused()).toBe(trigger);

    // Then toggle page labels, again from the keyboard (arrows, so the
    // Space is not taken as more type-ahead).
    await press("Enter");
    while (!focused()?.textContent?.startsWith("Show page labels"))
      await press("ArrowDown");
    await press(" ");
    expect(document.querySelector('[role="menu"]')).toBeNull();

    // Reopened: the thumbnail view is still the selected one, Large is the
    // size, and only page labels changed.
    await press("Enter");
    expect(checked("menuitemradio", "Thumbnails")).toBe("true");
    expect(checked("menuitemradio", "List")).toBe("false");
    expect(checked("menuitemcheckbox", "Show page labels")).toBe("false");
    expect(checked("menuitemcheckbox", "Show master markers")).toBe("false");
    while (!focused()?.textContent?.startsWith("Thumbnail size"))
      await press("ArrowDown");
    await press("ArrowRight");
    expect(checked("menuitemradio", "Large")).toBe("true");
    expect(checked("menuitemradio", "Medium")).toBe("false");

    // The shortcut column: at the trailing edge, in the item's own
    // foreground (no colour of its own, so a focused item's active
    // foreground carries into it), dimmed to 60 %. In the dark theme that
    // is readable small text over the menu and over a focused item.
    const shortcut = document.querySelector<HTMLElement>("[data-shortcut]")!;
    const classes = shortcut.className.split(/\s+/);
    expect(classes).toContain("ml-auto");
    expect(
      classes.filter((c) =>
        /^(?:text-(?!xs$|sm$|base$)|bg-|fill-|opacity-(?!60$))/.test(c),
      ),
    ).toEqual([]);
    expect(classes).toContain("opacity-60");
    expect(item("menuitem", "Go to page")!.className).toMatch(
      /(?:^|\s)flex(?:\s|$)/,
    );
    const onMenu = contrast(
      darkToken("paged-popover-fg"),
      darkToken("paged-popover"),
      0.6,
    );
    const onFocus = contrast(
      darkToken("paged-accent-fg"),
      darkToken("paged-accent"),
      0.6,
    );
    expect(onMenu).toBeGreaterThanOrEqual(4.5);
    expect(onFocus).toBeGreaterThanOrEqual(4.5);
  });
});
