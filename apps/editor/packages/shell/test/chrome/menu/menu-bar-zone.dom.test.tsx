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

// The header's zone around the menu bar (chrome/menu/MenuBarZone.tsx,
// more.ts): a zone that clips the bar nests one step at a time, and under
// Menu the zone keeps the one trigger's width, so a crowded header cannot
// take the whole menu away (the release check RC5 measures it in a
// browser, tests/e2e/direct-layout/menus/).

import { act, cleanup, render } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test } from "bun:test";

import {
  useMenuBarFit,
  useMenuBarZoneStyle,
} from "../../../src/chrome/menu/more";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../../src/state/editor-scope";

// A ResizeObserver the test drives: every observer, called on demand.
const observers: Array<() => void> = [];
const original = globalThis.ResizeObserver;
beforeEach(() => {
  observers.length = 0;
  globalThis.ResizeObserver = class {
    constructor(private readonly fn: () => void) {
      observers.push(() => this.fn());
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = original;
});

function Zone({ children }: { children: ReactNode }) {
  return (
    <div data-testid="zone" style={useMenuBarZoneStyle({ minWidth: 0 })}>
      {children}
    </div>
  );
}

function Bar() {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const fit = useMenuBarFit(bar, document.body);
  return <span ref={setBar} data-fit={fit} />;
}

const resize = () =>
  act(() => {
    for (const fn of observers) fn();
  });

test("a clipped zone nests the bar step by step; under Menu the zone keeps the trigger's width", async () => {
  const view = render(
    <EditorScopeProvider scope={createEditorScope()}>
      <Zone>
        <Bar />
      </Zone>
    </EditorScopeProvider>,
  );
  const zone = view.getByTestId("zone");
  const fit = () => zone.querySelector("[data-fit]")!.getAttribute("data-fit");
  // The bar overflows its zone.
  Object.defineProperty(zone, "scrollWidth", {
    configurable: true,
    value: 900,
  });
  Object.defineProperty(zone, "clientWidth", {
    configurable: true,
    value: 200,
  });
  expect(fit()).toBe("full");
  expect(zone.style.minWidth).not.toBe("max-content");
  await resize();
  expect(fit()).toBe("more");
  expect(zone.style.minWidth).not.toBe("max-content");
  await resize();
  expect(fit()).toBe("menu");
  expect(zone.style.minWidth).toBe("max-content");
  // Still clipped under Menu: nothing further to nest, nothing dropped.
  await resize();
  expect(fit()).toBe("menu");
});
