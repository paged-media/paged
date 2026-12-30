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

// A group of many panels: its shown tab is brought into view in the strip,
// and "⋯" lists every panel of the group, the shown one checked.

import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";

import { DirectLayoutProvider } from "../../src/layout/direct/direct-layout-state";
import { GroupHeader } from "../../src/layout/direct/Dock";
import type { LayoutGroup } from "../../src/layout/direct/layout-model";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { ContentSelectionProvider } from "../../src/state/content-selection-context";
import { DocumentProvider } from "../../src/state/document-context";
import {
  RegistriesProvider,
  useRegistries,
} from "../../src/state/registries-context";
import { SelectionProvider } from "../../src/state/selection-context";
import { WorkflowModeProvider } from "../../src/state/workflow-mode-context";

const NAMES = ["Pages", "Masters", "Layers", "Stories", "Styles", "Library"];

const client = new Proxy({} as Record<string, unknown>, {
  get: (_, key) =>
    typeof key === "symbol" || key === "then"
      ? undefined
      : ["subscribe", "onFatal", "onGestureGeometry"].includes(key)
        ? () => () => undefined
        : async () => null,
}) as unknown as CanvasClient;

function Panels() {
  const { panels } = useRegistries();
  useEffect(() => {
    const made = NAMES.map((title) =>
      panels.register({ id: title, title, component: () => null } as never),
    );
    return () => made.forEach((d) => d.dispose());
  }, [panels]);
  return null;
}

const header = (count: number, active: string) => {
  const tabs = NAMES.slice(0, count);
  const group = {
    id: "g",
    active,
    tabs: tabs.map((id) => ({ id })),
  } as unknown as LayoutGroup;
  return (
    <RegistriesProvider getEditor={() => ({})}>
      <CanvasClientProvider client={client}>
        <DocumentProvider>
          <ContentSelectionProvider>
            <SelectionProvider>
              <WorkflowModeProvider initialMode="design">
                <DirectLayoutProvider>
                  <Panels />
                  <GroupHeader
                    group={group}
                    tabs={tabs}
                    active={active}
                    tabDomId={(id) => `tab-${id}`}
                    panelDomId={(id) => `panel-${id}`}
                  />
                </DirectLayoutProvider>
              </WorkflowModeProvider>
            </SelectionProvider>
          </ContentSelectionProvider>
        </DocumentProvider>
      </CanvasClientProvider>
    </RegistriesProvider>
  );
};

const realRect = HTMLElement.prototype.getBoundingClientRect;
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
});

/** The strip is 200 px wide and scrolls; a tab is 64 px. */
function stubStrip() {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.getAttribute("role") === "tablist")
      return new DOMRect(0, 0, 200, 38);
    if (this.getAttribute("role") !== "tab") return realRect.call(this);
    const strip = this.parentElement!;
    const at = [...strip.children].indexOf(this) * 64 - strip.scrollLeft;
    return new DOMRect(at, 0, 64, 38);
  };
}

test("the shown tab is scrolled into view, at the end and back at the start", () => {
  stubStrip();
  const view = render(header(6, "Pages"));
  const strip = view.getByRole("tablist");
  expect(strip.scrollLeft).toBe(0);
  view.rerender(header(6, "Library"));
  expect(strip.scrollLeft).toBe(6 * 64 - 200);
  view.rerender(header(6, "Masters"));
  expect(strip.scrollLeft).toBe(64);
});

test("⋯ lists the panels of a group with more than four, the shown one checked", async () => {
  const listed = async (count: number) => {
    const view = render(header(count, "Layers"));
    const more = view.container.querySelector<HTMLElement>(
      "[data-dl-group-more]",
    )!;
    await act(async () => {
      more.focus();
      more.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(document.querySelector("[data-dl-close]")).not.toBeNull();
    const rows = [...document.querySelectorAll("[data-dl-show-tab]")].map(
      (el) => [el.textContent, el.getAttribute("aria-checked")],
    );
    cleanup();
    return rows;
  };
  expect(await listed(4)).toEqual([]);
  expect(await listed(6)).toEqual(
    NAMES.map((n) => [n, String(n === "Layers")]),
  );
});
