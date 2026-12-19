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

// The style list keeps the applied style in view: when the selection names
// another, and when the list gets lower (a laptop's dock, or the local
// values that arrive under it), until the user scrolls it.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "bun:test";

import { ApplyList } from "../../src/components/cockpit/apply-list";

const ROW = 30;
const RealResizeObserver = globalThis.ResizeObserver;
let resized: (() => void)[] = [];

beforeEach(() => {
  resized = [];
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) {
      resized.push(() => cb([], this as unknown as ResizeObserver));
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  globalThis.ResizeObserver = RealResizeObserver;
  cleanup();
});

const ids = ["a", "b", "c", "d", "e"];
const items = ids.map((id) => ({ selfId: id, name: id.toUpperCase() }));

/** The list in a box of `view` rows, each row where the box's scroll
 *  leaves it. */
function list(view: { rows: number }, applied: string) {
  const draw = (id: string) => (
    <ApplyList appliedId={id} items={items} glyph="¶" onApply={() => {}} />
  );
  const box = document.createElement("div");
  document.body.append(box);
  box.getBoundingClientRect = () => new DOMRect(0, 0, 200, view.rows * ROW);
  const rect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    const at = ids.indexOf(this.getAttribute("data-apply-item") ?? "");
    return at < 0
      ? rect.call(this)
      : new DOMRect(0, at * ROW - box.scrollTop, 200, ROW);
  };
  const shown = render(draw(applied), { container: box });
  return {
    box,
    apply: (id: string) => shown.rerender(draw(id)),
    lower: (rows: number) => {
      view.rows = rows;
      act(() => resized.forEach((r) => r()));
    },
    done: () => {
      HTMLElement.prototype.getBoundingClientRect = rect;
      box.remove();
    },
  };
}

test("the applied style comes to the top of a list that does not show it", () => {
  const l = list({ rows: 2 }, "a");
  expect(l.box.scrollTop).toBe(0);
  l.apply("d");
  expect(l.box.scrollTop).toBe(3 * ROW);
  l.done();
});

test("a list that gets lower shows it again; one the user scrolled stays", () => {
  const l = list({ rows: 5 }, "d");
  expect(l.box.scrollTop).toBe(0);
  l.lower(2);
  expect(l.box.scrollTop).toBe(3 * ROW);
  l.box.scrollTop = ROW;
  l.lower(1);
  expect(l.box.scrollTop).toBe(ROW);
  l.done();
});

test("with nothing to apply to, the list itself takes the focus, to be scrolled", () => {
  const off = render(
    <ApplyList appliedId="" items={items} glyph="¶" label="Paragraph" />,
  );
  expect(off.getByRole("group", { name: "Paragraph" }).tabIndex).toBe(0);
  off.unmount();
  const on = render(
    <ApplyList
      appliedId="a"
      items={items}
      glyph="¶"
      label="Paragraph"
      onApply={() => {}}
    />,
  );
  expect(on.queryByRole("group", { name: "Paragraph" })).toBeNull();
});
