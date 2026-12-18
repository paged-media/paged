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

// What the object tree took from its own copy into the kit's tree: several
// selected rows (Shift, Cmd or Ctrl toggles one), rows that are not
// selectable (they open and close), the selection made elsewhere revealed
// inside collapsed parents, the active row kept in the DOM when scrolled
// out of the window, Escape handed to the host, a row named by its
// content, and the drawn rows reported to the host.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";
import * as React from "react";

import {
  VirtualTree,
  revealPath,
  scrollToShowRow,
  type TreeNode,
} from "../src";

afterEach(cleanup);

/** Two sections that start closed, each with 40 rows. */
function nodes(): TreeNode[] {
  const out: TreeNode[] = [];
  for (let s = 0; s < 2; s++) {
    out.push({ id: `s${s}`, parentId: null, label: `Section ${s}` });
    for (let r = 0; r < 40; r++)
      out.push({ id: `s${s}r${r}`, parentId: `s${s}`, label: `Row ${s}.${r}` });
  }
  return out;
}

const isSection = (n: TreeNode) => n.parentId === null;

function Multi(props: {
  selected?: string[];
  onEscape?: () => void;
  onWindow?: (ids: readonly string[]) => void;
  onSelect?: (id: string, mode: string) => void;
}) {
  const [selected, setSelected] = React.useState<string[]>(
    props.selected ?? [],
  );
  return (
    <VirtualTree
      label="Objects"
      nodes={nodes()}
      selectedIds={props.selected ?? selected}
      selectable={(n) => !isSection(n)}
      defaultExpanded={isSection}
      height={240}
      onEscape={props.onEscape}
      onWindow={props.onWindow}
      onSelect={(id, _, mode) => {
        props.onSelect?.(id, mode);
        setSelected((prev) =>
          mode === "toggle"
            ? prev.includes(id)
              ? prev.filter((x) => x !== id)
              : [...prev, id]
            : [id],
        );
      }}
    />
  );
}

const tree = () => document.querySelector<HTMLElement>('[role="tree"]')!;
const row = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const activeId = () =>
  document
    .getElementById(tree().getAttribute("aria-activedescendant")!)
    ?.getAttribute("data-tree-row");
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(tree(), { key, ...init });

describe("VirtualTree: several selected", () => {
  it("is multiselectable; Shift or Cmd toggles a row in and out; a plain press replaces", () => {
    const onSelect = vi.fn();
    render(<Multi onSelect={onSelect} />);
    expect(tree().getAttribute("aria-multiselectable")).toBe("true");
    act(() => tree().focus());
    press("ArrowDown"); // s0r0
    press("Enter");
    press("ArrowDown"); // s0r1
    press(" ", { shiftKey: true });
    expect(row("s0r0")!.getAttribute("aria-selected")).toBe("true");
    expect(row("s0r1")!.getAttribute("aria-selected")).toBe("true");
    act(() => {
      fireEvent.click(row("s0r0")!, { metaKey: true });
    });
    expect(row("s0r0")!.getAttribute("aria-selected")).toBe("false");
    expect(onSelect.mock.calls.map((c) => c[1])).toEqual([
      "replace",
      "toggle",
      "toggle",
    ]);
    act(() => {
      fireEvent.click(row("s0r5")!);
    });
    expect(row("s0r1")!.getAttribute("aria-selected")).toBe("false");
    expect(row("s0r5")!.getAttribute("aria-selected")).toBe("true");
  });

  it("a row that cannot be selected has no aria-selected; Enter opens and closes it", () => {
    const onSelect = vi.fn();
    render(<Multi onSelect={onSelect} />);
    expect(row("s0")!.hasAttribute("aria-selected")).toBe(false);
    expect(row("s0r0")!.getAttribute("aria-selected")).toBe("false");
    act(() => tree().focus());
    press("End");
    for (let i = 0; i < 50 && activeId() !== "s1"; i++) press("ArrowUp");
    expect(activeId()).toBe("s1");
    press("Enter");
    expect(row("s1")!.getAttribute("aria-expanded")).toBe("false");
    press("Enter");
    expect(row("s1")!.getAttribute("aria-expanded")).toBe("true");
    act(() => {
      fireEvent.click(row("s1")!);
    });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("VirtualTree: the selection made elsewhere", () => {
  it("opens its collapsed parent, becomes the active row and is scrolled into view", () => {
    function Collapsing(props: { selected: string[] }) {
      return (
        <VirtualTree
          label="Objects"
          nodes={nodes()}
          selectedIds={props.selected}
          defaultExpanded={false}
          height={240}
        />
      );
    }
    const view = render(<Collapsing selected={[]} />);
    expect(row("s1r30")).toBe(null);
    expect(tree().getAttribute("data-tree-rows")).toBe("2");
    view.rerender(<Collapsing selected={["s1r30"]} />);
    // Section 1 opened: its 40 rows are on show.
    expect(tree().getAttribute("data-tree-rows")).toBe("42");
    expect(row("s1r30")!.getAttribute("aria-selected")).toBe("true");
    expect(activeId()).toBe("s1r30");
    // Row 32 of the visible list (s0, s1, s1r0…s1r30) in a 10-row window.
    expect(tree().scrollTop).toBe(scrollToShowRow(32, 0, 240, 24));
  });

  it("keeps the active row in the DOM when the window scrolls away from it", () => {
    render(<Multi />);
    act(() => tree().focus());
    press("ArrowDown");
    expect(activeId()).toBe("s0r0");
    act(() => {
      tree().scrollTop = 60 * 24;
      fireEvent.scroll(tree());
    });
    expect(row("s0r0")).not.toBe(null);
    expect(activeId()).toBe("s0r0");
  });
});

describe("VirtualTree: what the host takes", () => {
  it("Escape goes to the host's onEscape; without one it is not the tree's", () => {
    const onEscape = vi.fn();
    const view = render(<Multi onEscape={onEscape} />);
    const handled = !fireEvent.keyDown(tree(), { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(handled).toBe(true);
    view.unmount();
    render(<Multi />);
    expect(fireEvent.keyDown(tree(), { key: "Escape" })).toBe(true);
  });

  it("a row named by its content, and the drawn rows reported as they change", () => {
    const onWindow = vi.fn();
    render(
      <VirtualTree
        label="Objects"
        nodes={nodes()}
        height={240}
        overscan={0}
        rowName={() => null}
        renderRow={(r) => <span>{`${r.label}, page 1`}</span>}
        rowAttrs={(r) => ({ "data-kind": r.depth === 0 ? "section" : "row" })}
        onWindow={onWindow}
      />,
    );
    const r = row("s0r0")!;
    expect(r.hasAttribute("aria-label")).toBe(false);
    // Named by its content: the text it shows (a leaf has no toggle glyph).
    expect(r.textContent).toBe("Row 0.0, page 1");
    expect(r.getAttribute("data-kind")).toBe("row");
    expect(onWindow).toHaveBeenLastCalledWith(
      Array.from({ length: 10 }, (_, i) => (i === 0 ? "s0" : `s0r${i - 1}`)),
    );
    act(() => {
      tree().scrollTop = 20 * 24;
      fireEvent.scroll(tree());
    });
    const drawn = onWindow.mock.lastCall![0] as string[];
    expect(drawn).toContain("s0r19");
    expect(drawn).not.toContain("s0r0");
    // The active row (the first, by default) is drawn wherever it is.
    expect(drawn[0]).toBe("s0");
  });

  it("revealPath opens each closed ancestor once, and returns the map itself when none is", () => {
    const parent = (id: string) =>
      ({ c: "b", b: "a", a: null })[id] as string | null;
    const none = new Map<string, boolean>();
    const open = revealPath(none, parent, "c");
    expect([...open]).toEqual([
      ["b", true],
      ["a", true],
    ]);
    expect(revealPath(open, parent, "c")).toBe(open);
  });
});
