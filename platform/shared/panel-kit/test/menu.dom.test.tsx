/*
 * This file is part of paged (https://paged.media).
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

// The kit's menu button (src/menu.tsx): role=menu semantics, the arrow
// keys over the entries that can be chosen, Escape back to the trigger
// without going further, a press outside closes it, choosing runs the
// action after focus is back on the trigger.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { MenuButton, nextMenuIndex, type MenuItem } from "../src";

afterEach(cleanup);

function mount(chosen: string[], outer: string[] = []) {
  const items: MenuItem[] = [
    { id: "rename", label: "Rename", onSelect: () => chosen.push("rename") },
    {
      id: "up",
      label: "Move up",
      disabled: true,
      onSelect: () => chosen.push("up"),
    },
    { id: "down", label: "Move down", onSelect: () => chosen.push("down") },
    {
      id: "delete",
      label: "Delete",
      onSelect: () => chosen.push("delete"),
      data: { "data-test-delete": "" },
    },
  ];
  const view = render(
    <div
      onKeyDown={(e) => {
        outer.push(e.key);
      }}
    >
      <MenuButton
        label="More for Soft round"
        items={items}
        triggerData={{ "data-test-trigger": "" }}
      >
        ⋯
      </MenuButton>
      <button type="button" data-test-outside>
        outside
      </button>
    </div>,
  );
  const trigger = view.container.querySelector<HTMLButtonElement>(
    "[data-test-trigger]",
  )!;
  const menu = () => view.container.querySelector<HTMLElement>('[role="menu"]');
  const items$ = () => [
    ...view.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ];
  return { view, trigger, menu, items: items$ };
}

describe("MenuButton", () => {
  it("the trigger says it has a menu; opening shows role=menu and focuses the first entry", async () => {
    const m = mount([]);
    expect(m.trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(m.trigger.getAttribute("aria-expanded")).toBe("false");
    expect(m.menu()).toBeNull();
    await act(async () => {
      fireEvent.click(m.trigger);
    });
    expect(m.trigger.getAttribute("aria-expanded")).toBe("true");
    expect(m.menu()?.getAttribute("aria-label")).toBe("More for Soft round");
    expect(m.items().map((b) => b.textContent)).toEqual([
      "Rename",
      "Move up",
      "Move down",
      "Delete",
    ]);
    expect(m.items().every((b) => b.tabIndex === -1)).toBe(true);
    expect(document.activeElement).toBe(m.items()[0]!);
  });

  it("the arrows skip what cannot be chosen and wrap; Home and End go to the ends", async () => {
    const m = mount([]);
    await act(async () => {
      fireEvent.click(m.trigger);
    });
    const [rename, , down, del] = m.items();
    fireEvent.keyDown(rename!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(down!);
    fireEvent.keyDown(down!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(del!);
    fireEvent.keyDown(del!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rename!);
    fireEvent.keyDown(rename!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(del!);
    fireEvent.keyDown(del!, { key: "Home" });
    expect(document.activeElement).toBe(rename!);
    fireEvent.keyDown(rename!, { key: "End" });
    expect(document.activeElement).toBe(del!);
  });

  it("Escape closes, focus goes back to the trigger, and the key goes no further", async () => {
    const outer: string[] = [];
    const m = mount([], outer);
    await act(async () => {
      fireEvent.click(m.trigger);
    });
    await act(async () => {
      fireEvent.keyDown(m.items()[0]!, { key: "Escape" });
    });
    expect(m.menu()).toBeNull();
    expect(document.activeElement).toBe(m.trigger);
    expect(outer).not.toContain("Escape");
  });

  it("choosing runs the action once, closes the menu and puts focus on the trigger first", async () => {
    const chosen: string[] = [];
    const m = mount(chosen);
    await act(async () => {
      fireEvent.click(m.trigger);
    });
    await act(async () => {
      fireEvent.click(
        m.view.container.querySelector<HTMLButtonElement>(
          "[data-test-delete]",
        )!,
      );
    });
    expect(chosen).toEqual(["delete"]);
    expect(m.menu()).toBeNull();
    expect(document.activeElement).toBe(m.trigger);
    // A disabled entry does nothing.
    await act(async () => {
      fireEvent.click(m.trigger);
    });
    await act(async () => {
      fireEvent.click(m.items()[1]!);
    });
    expect(chosen).toEqual(["delete"]);
  });

  it("a press outside closes it", async () => {
    const m = mount([]);
    await act(async () => {
      fireEvent.click(m.trigger);
    });
    await act(async () => {
      fireEvent.pointerDown(
        m.view.container.querySelector("[data-test-outside]")!,
      );
    });
    expect(m.menu()).toBeNull();
  });

  it("ArrowDown on the trigger opens it", async () => {
    const m = mount([]);
    await act(async () => {
      fireEvent.keyDown(m.trigger, { key: "ArrowDown" });
    });
    expect(m.menu()).not.toBeNull();
  });
});

describe("nextMenuIndex", () => {
  it("wraps and skips", () => {
    expect(nextMenuIndex([false, true, false], 0, 1)).toBe(2);
    expect(nextMenuIndex([false, true, false], 2, 1)).toBe(0);
    expect(nextMenuIndex([false, true, false], 0, -1)).toBe(2);
    expect(nextMenuIndex([true, true], 0, 1)).toBe(-1);
  });
});
