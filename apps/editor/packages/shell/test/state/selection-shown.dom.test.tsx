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

// SelectionShown: a dock tab's panel reads the selection given anew each
// time the tab shows, so a selection made while the tab was hidden reaches
// its fields (the Slide panel's rows, editor tests' slide spec).

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { memo } from "react";
import type { ElementId } from "@paged-media/client";

import {
  SelectionProvider,
  SelectionShown,
  useSelection,
} from "../../src/state/selection-context";

afterEach(cleanup);

const A: ElementId = { kind: "textFrame", id: "a" } as ElementId;
const B: ElementId = { kind: "textFrame", id: "b" } as ElementId;

function mount() {
  let outer: ReturnType<typeof useSelection> | null = null;
  const seen: ReturnType<typeof useSelection>[] = [];
  function Outer() {
    outer = useSelection();
    return null;
  }
  // A reader that renders only when its context does (a compiled panel
  // field below memoized parents).
  const Reader = memo(function Reader() {
    seen.push(useSelection());
    return null;
  });
  const tree = (shown: boolean) => (
    <SelectionProvider>
      <Outer />
      <SelectionShown shown={shown}>
        <Reader />
      </SelectionShown>
    </SelectionProvider>
  );
  const r = render(tree(true));
  return {
    outer: () => outer!,
    last: () => seen[seen.length - 1]!,
    renders: () => seen.length,
    show: (shown: boolean) => r.rerender(tree(shown)),
  };
}

describe("SelectionShown", () => {
  test("hidden, the editor's selection passes through; shown, a fresh value with the same selection", () => {
    const m = mount();
    act(() => m.outer().setElementSelection([A]));
    expect(m.last()).not.toBe(m.outer());
    expect(m.last().elementSelection).toEqual([A]);
    m.show(false);
    expect(m.last()).toBe(m.outer());
  });

  test("showing the tab again renders its readers, with the selection as it is now", () => {
    const m = mount();
    act(() => m.outer().setElementSelection([A]));
    m.show(false);
    act(() => m.outer().setElementSelection([B]));
    const before = m.renders();
    m.show(true);
    expect(m.renders()).toBeGreaterThan(before);
    expect(m.last().elementSelection).toEqual([B]);
  });

  test("shown again with nothing changed, the readers still render anew", () => {
    const m = mount();
    m.show(false);
    const before = m.renders();
    m.show(true);
    expect(m.renders()).toBe(before + 1);
  });
});
