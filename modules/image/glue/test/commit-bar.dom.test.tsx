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

// The Image panel's commit bar sticks while the panel has room for the bar
// and as much again under it, and scrolls with the sections in a panel too
// short for that (one of several in a Direct Layout dock).

import { afterEach, expect, it } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";

import { CommitBar } from "../src/panels/sections/commit-bar";

const observe = globalThis.ResizeObserver;
afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = observe;
});

it("the commit bar sticks only where the panel has room under it", () => {
  let measure = () => {};
  globalThis.ResizeObserver = class {
    constructor(read: () => void) {
      measure = read;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  const { container } = render(
    <div style={{ overflowY: "auto" }}>
      <CommitBar>Apply</CommitBar>
    </div>,
  );
  const scroller = container.firstElementChild as HTMLElement;
  const bar = scroller.firstElementChild as HTMLElement;
  const resize = (panel: number) => {
    Object.defineProperty(bar, "offsetHeight", {
      value: 120,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: panel,
      configurable: true,
    });
    act(() => measure());
    return bar.style.position;
  };
  expect(bar.style.position).toBe("sticky");
  expect(resize(145)).toBe("static");
  expect(resize(480)).toBe("sticky");
});
