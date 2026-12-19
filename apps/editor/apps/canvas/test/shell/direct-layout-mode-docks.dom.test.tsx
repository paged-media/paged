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

// Direct Layout: a workflow mode's workspace opens with the mode's panels
// (editor ADR 1251, amendment of 2026-12-19). The app's own modes
// (cockpit-modes.ts) over the whole PagedShell: Design is the reference
// docks, Check leads its docks with the Check panel and Output readiness,
// and each workspace keeps the changes made to it.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";
import { useLayoutEffect } from "react";

import {
  cockpitActionsOf,
  createEditorScope,
  memoryStorage,
  setEditorStorage,
  useWorkflowMode,
  type WorkflowMode,
} from "@paged-media/shell";

import { COCKPIT_MODES } from "../../src/app/cockpit-modes";
import { settle, testClient, TestShell } from "../support/test-shell";

const PANELS = [
  "paged.pages",
  "paged.layers",
  "paged.stories",
  "paged.paragraph-styles",
  "paged.paragraph",
  "paged.swatches",
  "paged.properties",
  "paged.character",
  "paged.story-inspector",
  "paged.check",
  "paged.output-readiness",
  "paged.object-styles",
];

afterEach(() => cleanup());

async function mount() {
  const client = await testClient();
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let setMode!: (mode: WorkflowMode) => void;
  function Modes() {
    const value = useWorkflowMode();
    useLayoutEffect(() => {
      setMode = value.setMode;
    });
    return null;
  }
  let root!: HTMLElement;
  await act(async () => {
    root = render(
      <TestShell
        client={client}
        scope={scope}
        shell="direct"
        embedded
        modes={COCKPIT_MODES}
        panels={PANELS.map((id) => ({
          id,
          title: id,
          component: () => <input aria-label={id} />,
        }))}
      >
        <Modes />
      </TestShell>,
    ).container;
  });
  await settle();
  return {
    /** Each group's tabs, top to bottom, the shown one marked. */
    dock: (side: "left" | "right") =>
      [
        ...root.querySelectorAll(
          `[data-dl-region="${side}-dock"] [role="tablist"]`,
        ),
      ].map((list) =>
        [...list.querySelectorAll('[role="tab"]')].map(
          (t) =>
            (t.getAttribute("aria-selected") === "true" ? "*" : "") +
            t.getAttribute("data-dl-id"),
        ),
      ),
    mode: async (mode: WorkflowMode) => {
      await act(async () => setMode(mode));
      await settle();
    },
    /** The text field panel `id` draws. */
    field: (id: string) =>
      root.querySelector<HTMLInputElement>(`input[aria-label="${id}"]`),
    open: async (id: string) => {
      await act(async () => cockpitActionsOf(scope).openPanel?.(id));
      await settle();
    },
  };
}

const REFERENCE = {
  left: [["*paged.pages"], ["*paged.layers", "paged.stories"]],
  right: [
    ["*paged.paragraph-styles"],
    ["*paged.paragraph"],
    ["*paged.swatches"],
  ],
};

test("Check opens with the Check panel and Output readiness; Design is the reference docks", async () => {
  const shell = await mount();
  expect(shell.dock("left")).toEqual(REFERENCE.left);
  expect(shell.dock("right")).toEqual(REFERENCE.right);

  await shell.mode("prepress");
  expect(shell.dock("left")).toEqual([["*paged.check"], ...REFERENCE.left]);
  expect(shell.dock("right")).toEqual([
    ["*paged.output-readiness"],
    ...REFERENCE.right,
  ]);
});

test("Content shows Stories where the docks hold it, and leads with Character", async () => {
  const shell = await mount();
  await shell.mode("content");
  expect(shell.dock("left")).toEqual([
    ["*paged.pages"],
    ["paged.layers", "*paged.stories"],
  ]);
  expect(shell.dock("right")[0]).toEqual([
    "*paged.character",
    "paged.story-inspector",
  ]);
});

test("a workspace keeps its own panels when another is shown", async () => {
  const shell = await mount();
  await shell.mode("prepress");
  await shell.open("paged.object-styles");
  const check = shell.dock("right");
  expect(check.flat()).toContain("*paged.object-styles");
  expect(check.flat()).toContain("paged.output-readiness");

  await shell.mode("design");
  expect(shell.dock("right")).toEqual(REFERENCE.right);
  await shell.mode("prepress");
  expect(shell.dock("right")).toEqual(check);
});

test("a panel only one workspace shows stays mounted, with its state, while another is on show", async () => {
  const shell = await mount();
  expect(shell.field("paged.check")).toBeNull();
  await shell.mode("prepress");
  const check = shell.field("paged.check")!;
  check.value = "overset";

  await shell.mode("design");
  expect(shell.dock("left")).toEqual(REFERENCE.left);
  expect(shell.field("paged.check")).toBe(check);
  // Hidden, not on show.
  expect(check.closest('[style*="display: none"]')).not.toBeNull();

  await shell.mode("prepress");
  expect(shell.dock("left")[0]).toEqual(["*paged.check"]);
  expect(shell.field("paged.check")).toBe(check);
  expect(check.value).toBe("overset");
});
