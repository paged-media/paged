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

// Direct Layout: a dock group's header (editor ADR 1251, "the docks in the
// brief's geometry"). A tab may carry a shorter name than its panel's
// title; a panel's own menu entries stand at the head of the group's "⋯",
// above Move, Collapse and Close; and the panel shows no "⋯" of its own
// there.

import { act, cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "bun:test";
import { useState } from "react";

import {
  createEditorScope,
  memoryStorage,
  PanelMenu,
  setEditorStorage,
} from "@paged-media/shell";

import { settle, testClient, TestShell } from "../support/test-shell";

afterEach(() => cleanup());

function Pages() {
  const [grouped, setGrouped] = useState(true);
  const [picked, setPicked] = useState(0);
  return (
    <>
      <output>{`${grouped} ${picked}`}</output>
      <PanelMenu
        label="Options for Pages"
        items={[
          {
            id: "group",
            label: "Group facing pages",
            checked: grouped,
            onSelect: () => setGrouped(!grouped),
            data: { "data-test-group": "" },
          },
          {
            id: "delete",
            label: "Delete pages…",
            unavailable: picked ? null : "Pick the pages first",
            onSelect: () => setPicked(0),
            data: { "data-test-delete": "" },
          },
        ]}
      />
    </>
  );
}

async function mount() {
  const client = await testClient();
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let root!: HTMLElement;
  await act(async () => {
    root = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={[
          { id: "paged.pages", title: "Pages", component: Pages },
          {
            id: "paged.master-pages",
            title: "Master pages",
            tabTitle: "Masters",
            component: () => null,
          },
          { id: "paged.layers", title: "Layers", component: () => null },
        ]}
      />,
    ).container;
  });
  await settle();
  const user = userEvent.setup();
  return {
    root,
    async more(group: string) {
      const trigger = root.querySelector<HTMLElement>(
        `[data-dl-group="${group}"] [data-dl-group-more]`,
      )!;
      await act(async () => trigger.focus());
      await user.keyboard("{Enter}");
      await settle();
      return [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')];
    },
    async click(el: Element) {
      await user.click(el);
      await settle();
    },
  };
}

test("a panel's own entries lead its group's menu, and act on the panel", async () => {
  const { root, more, click } = await mount();
  expect(root.querySelector("[data-panel-menu]")).toBeNull();

  const items = await more("left.pages");
  expect(items.slice(0, 2).map((i) => i.getAttribute("role"))).toEqual([
    "menuitemcheckbox",
    "menuitem",
  ]);
  expect(items[0]!.getAttribute("aria-checked")).toBe("true");
  // What cannot act says why, and stays shown.
  expect(items[1]!.getAttribute("aria-disabled")).toBe("true");
  expect(items[1]!.textContent).toBe("Delete pages…Pick the pages first");
  // The group's own commands follow.
  const at = (sel: string) => items.indexOf(document.querySelector(sel)!);
  expect(at("[data-dl-move]")).toBeGreaterThan(1);
  expect(at("[data-dl-collapse]")).toBeGreaterThan(at("[data-dl-move]"));
  expect(at("[data-dl-close]")).toBe(items.length - 1);

  await click(items[0]!);
  expect(root.querySelector("output")!.textContent).toBe("false 0");
  const again = await more("left.pages");
  expect(again[0]!.getAttribute("aria-checked")).toBe("false");
});

test("Collapse in the group's menu leaves a labelled row, whose menu opens it again", async () => {
  const { root, more, click } = await mount();
  const group = () =>
    root.querySelector('[data-dl-group="left.pages"]') as HTMLElement;
  const body = () => group().querySelector("[data-dl-content] output");
  expect(body()).not.toBeNull();
  await more("left.pages");
  await click(document.querySelector("[data-dl-collapse]")!);
  expect(
    group()
      .querySelector("[data-dl-collapse-group]")!
      .getAttribute("aria-expanded"),
  ).toBe("false");
  // The row keeps its panels' names; a closed panel offers no options.
  expect(group().querySelector('[role="tab"]')!.textContent).toBe("Pages");
  const items = await more("left.pages");
  expect(items.some((i) => i.hasAttribute("data-test-group"))).toBe(false);
  await click(document.querySelector("[data-dl-collapse]")!);
  expect(
    group()
      .querySelector("[data-dl-collapse-group]")!
      .getAttribute("aria-expanded"),
  ).toBe("true");
});

test("a tab shows its panel's short name, and says the title", async () => {
  const { root } = await mount();
  const tab = root.querySelector<HTMLElement>(
    '[role="tab"][data-dl-id="paged.master-pages"]',
  );
  expect(tab?.textContent).toBe("Masters");
  expect(tab?.title).toBe("Master pages");
});

test("the group's collapse button names the panel it shows", async () => {
  const { root, click } = await mount();
  const group = () =>
    root.querySelector('[data-dl-group="left.pages"]') as HTMLElement;
  const collapse = () =>
    group().querySelector<HTMLElement>("[data-dl-collapse-group]")!;
  expect(collapse().getAttribute("aria-label")).toBe("Collapse Pages");
  await click(
    group().querySelector('[role="tab"][data-dl-id="paged.master-pages"]')!,
  );
  expect(collapse().getAttribute("aria-label")).toBe("Collapse Master pages");
});
