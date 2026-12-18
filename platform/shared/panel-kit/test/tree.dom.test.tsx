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

// The windowed tree (`VirtualTree`): 600-odd rows with only a window of
// them in the DOM, tree semantics and keys, the active row and the
// selection kept apart, collapse and expand around the active row, the
// orphan group and the filter.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";
import * as React from "react";

import {
  buildTreeRows,
  ORPHAN_GROUP_ID,
  VirtualTree,
  type TreeNode,
} from "../src";

afterEach(cleanup);

/** A publication of 30 sections; each has an article with 19 rows under
 *  it, and every fifth row holds a figure: 721 nodes. */
function publication(): TreeNode[] {
  const nodes: TreeNode[] = [
    { id: "pub", parentId: null, label: "Publication" },
  ];
  for (let s = 0; s < 30; s++) {
    nodes.push({ id: `s${s}`, parentId: "pub", label: `Section ${s}` });
    for (let r = 0; r < 19; r++) {
      nodes.push({
        id: `s${s}r${r}`,
        parentId: `s${s}`,
        label: `Row ${s}.${r}`,
      });
      if (r % 5 === 0)
        nodes.push({
          id: `s${s}r${r}f`,
          parentId: `s${s}r${r}`,
          label: `Figure ${s}.${r}`,
        });
    }
  }
  return nodes;
}

function Harness(props: {
  nodes: TreeNode[];
  filter?: string;
  onSelect?: (id: string) => void;
}) {
  const [selected, setSelected] = React.useState<string | null>(null);
  return (
    <VirtualTree
      label="Structure"
      nodes={props.nodes}
      filter={props.filter}
      selectedId={selected}
      onSelect={(id) => {
        setSelected(id);
        props.onSelect?.(id);
      }}
    />
  );
}

const tree = () => document.querySelector<HTMLElement>('[role="tree"]')!;
const items = () => [
  ...document.querySelectorAll<HTMLElement>('[role="treeitem"]'),
];
const row = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const activeRow = () =>
  document.getElementById(tree().getAttribute("aria-activedescendant")!);
const press = (key: string, times = 1) => {
  for (let i = 0; i < times; i++) fireEvent.keyDown(tree(), { key });
};

describe("buildTreeRows", () => {
  it("lists orphans and a cycle in one group at the end, never as roots", () => {
    const rows = buildTreeRows(
      [
        { id: "a", parentId: null, label: "A" },
        { id: "b", parentId: "a", label: "B" },
        { id: "lost", parentId: "gone", label: "Lost" },
        { id: "x", parentId: "y", label: "X" },
        { id: "y", parentId: "x", label: "Y" },
      ],
      "Unattached items",
    );
    expect(rows.map((r) => [r.id, r.depth, r.parentId])).toEqual([
      ["a", 0, null],
      ["b", 1, "a"],
      [ORPHAN_GROUP_ID, 0, null],
      ["lost", 1, ORPHAN_GROUP_ID],
      ["x", 1, ORPHAN_GROUP_ID],
      ["y", 1, ORPHAN_GROUP_ID],
    ]);
    expect(rows[2]!.label).toBe("Unattached items");
    expect(rows.find((r) => r.id === "a")!.setSize).toBe(2);
  });

  it("keeps an orphan's own members under it", () => {
    const rows = buildTreeRows(
      [
        { id: "g", parentId: "gone", label: "Group" },
        { id: "m1", parentId: "g", label: "Member 1" },
        { id: "m2", parentId: "g", label: "Member 2" },
        { id: "lost", parentId: "gone", label: "Lost" },
      ],
      "Unattached items",
    );
    expect(
      rows.map((r) => [r.id, r.depth, r.parentId, r.posInSet, r.setSize]),
    ).toEqual([
      [ORPHAN_GROUP_ID, 0, null, 1, 1],
      ["g", 1, ORPHAN_GROUP_ID, 1, 2],
      ["m1", 2, "g", 1, 2],
      ["m2", 2, "g", 2, 2],
      ["lost", 1, ORPHAN_GROUP_ID, 2, 2],
    ]);
    expect(rows.find((r) => r.id === "g")!.hasChildren).toBe(true);
  });
});

describe("VirtualTree", () => {
  it("renders a window of 721 rows, with tree semantics and parentage in the name", () => {
    render(<Harness nodes={publication()} />);
    expect(tree().getAttribute("data-tree-rows")).toBe("721");
    expect(items().length).toBeLessThan(40);
    const figure = row("s0r0f")!;
    expect(figure.getAttribute("aria-level")).toBe("4");
    expect(figure.getAttribute("aria-label")).toBe(
      "Figure 0.0, in Publication › Section 0 › Row 0.0",
    );
    expect(row("s0")!.getAttribute("aria-expanded")).toBe("true");
    expect(row("s0")!.getAttribute("aria-posinset")).toBe("1");
    expect(row("s0")!.getAttribute("aria-setsize")).toBe("30");
  });

  it("past row 500: a nested figure selected, its parent collapsed and expanded again", () => {
    const onSelect = vi.fn();
    render(<Harness nodes={publication()} onSelect={onSelect} />);
    act(() => tree().focus());
    press("ArrowDown", 520);
    // Row 520 in view: the window moved with the active row.
    expect(Number(tree().scrollTop)).toBeGreaterThan(500 * 24 - 320);
    // The next figure below the active row.
    let active = activeRow()!;
    while (!active.getAttribute("data-tree-row")!.endsWith("f")) {
      press("ArrowDown");
      active = activeRow()!;
    }
    const figure = active.getAttribute("data-tree-row")!;
    const parent = figure.slice(0, -1);
    press("Enter");
    expect(onSelect).toHaveBeenLastCalledWith(figure);
    expect(row(figure)!.getAttribute("aria-selected")).toBe("true");
    // Activation and selection are apart: moving does not select.
    press("ArrowUp");
    expect(row(figure)!.getAttribute("aria-selected")).toBe("true");
    press("ArrowDown");
    // Collapse the parent with its toggle: the parent becomes active.
    act(() => {
      row(parent)!.querySelector<HTMLElement>("[data-tree-toggle]")!.click();
    });
    expect(row(parent)!.getAttribute("aria-expanded")).toBe("false");
    expect(row(figure)).toBe(null);
    expect(activeRow()!.getAttribute("data-tree-row")).toBe(parent);
    expect(document.activeElement).toBe(tree());
    // Expand again: the same figure, once.
    press("ArrowRight");
    expect(row(parent)!.getAttribute("aria-expanded")).toBe("true");
    press("ArrowRight");
    expect(activeRow()!.getAttribute("data-tree-row")).toBe(figure);
    expect(row(figure)!.getAttribute("aria-selected")).toBe("true");
    const ids = items().map((i) => i.getAttribute("data-tree-row"));
    expect(new Set(ids).size).toBe(ids.length);
    expect(tree().getAttribute("data-tree-rows")).toBe("721");
  });

  it("Left on a child goes to the parent; Left again collapses; Home and End reach the ends", () => {
    render(<Harness nodes={publication()} />);
    act(() => tree().focus());
    press("ArrowDown", 3); // Publication › Section 0 › Row 0.0 › Figure 0.0
    expect(activeRow()!.getAttribute("data-tree-row")).toBe("s0r0f");
    press("ArrowLeft");
    expect(activeRow()!.getAttribute("data-tree-row")).toBe("s0r0");
    press("ArrowLeft");
    expect(row("s0r0")!.getAttribute("aria-expanded")).toBe("false");
    press("End");
    expect(activeRow()!.getAttribute("data-tree-row")).toBe("s29r18");
    press("Home");
    expect(activeRow()!.getAttribute("data-tree-row")).toBe("pub");
  });

  it("orphans are an explicit, recoverable group", () => {
    const onSelect = vi.fn();
    render(
      <Harness
        nodes={[
          { id: "a", parentId: null, label: "A" },
          { id: "lost", parentId: "gone", label: "Lost caption" },
        ]}
        onSelect={onSelect}
      />,
    );
    const group = row(ORPHAN_GROUP_ID)!;
    expect(group.getAttribute("aria-label")).toBe("Unattached items");
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(row("lost")!.getAttribute("aria-label")).toBe(
      "Lost caption, in Unattached items",
    );
    act(() => row("lost")!.click());
    expect(onSelect).toHaveBeenLastCalledWith("lost");
  });

  it("a filter shows matches and their ancestors; the selection survives it", () => {
    const view = render(<Harness nodes={publication()} />);
    act(() => row("s0r5")!.click());
    expect(row("s0r5")!.getAttribute("aria-selected")).toBe("true");
    view.rerender(<Harness nodes={publication()} filter="figure 12.1" />);
    // Figure 12.10, 12.15 and their ancestors.
    expect(items().map((i) => i.getAttribute("data-tree-row"))).toEqual([
      "pub",
      "s12",
      "s12r10",
      "s12r10f",
      "s12r15",
      "s12r15f",
    ]);
    expect(row("s0r5")).toBe(null);
    view.rerender(<Harness nodes={publication()} filter="" />);
    expect(row("s0r5")!.getAttribute("aria-selected")).toBe("true");
  });
});
