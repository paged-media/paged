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

// Layout ▸ Create guides… over the real engine: rows and columns with
// gutters, previewed on a picture of the page before anything is written,
// created as one batch (one undo step); gutters that leave no room create
// nothing.

import { afterEach, describe, expect, test } from "bun:test";
import type { PageSummary, PlannedGuide } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import {
  buildCreateGuidesCommands,
  CREATE_GUIDES_COMMAND,
  CreateGuidesDialog,
} from "../../src/panels/pages/create-guides-dialog";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);
const input = (label: string) =>
  q<HTMLInputElement>(`input[aria-label="${label}"]`)!;

async function guides(h: PanelHarness) {
  const spreads = (await h.client.collection("spreads")) as Array<{
    guides?: Array<{ orientation: string; position: number }>;
  }>;
  return spreads.flatMap((s) => s.guides ?? []);
}

async function mount() {
  const h = await mountPanel(CreateGuidesDialog, {
    id: "paged.layout.createGuidesDialog",
  });
  for (const c of buildCreateGuidesCommands())
    if (!h.registries.commands.get(c.id)) h.registries.commands.register(c);
  if (!h.registries.commands.get("paged.editor.undo"))
    h.registries.commands.register({
      id: "paged.editor.undo",
      title: "Undo",
      category: "Edit",
      handler: () => h.client.undo(),
    });
  await h.act(() => h.registries.commands.invoke(CREATE_GUIDES_COMMAND));
  await h.settle();
  return h;
}

describe("Create guides…", () => {
  test("Layout ▸ Create guides… previews the grid, then creates it in one undo step", async () => {
    covers("command:paged.layout.createGuides");
    const h = await mount();
    expect(q("[data-create-guides-dialog]")).not.toBeNull();
    expect(await guides(h)).toEqual([]);

    await h.typeInto(input("Rows Number"), "2");
    await h.typeInto(input("Columns Number"), "3");
    const [p] = (await h.client.collection("pages")) as PageSummary[];
    // What the engine says it will make.
    const grid = {
      page: p!.selfId,
      rows: 2,
      rowGutter: 12,
      columns: 3,
      columnGutter: 12,
      fit: "margins" as const,
    };
    const seen = await h.client.lookup({ kind: "guideGrid", grid });
    const plan = seen.answer as PlannedGuide[];
    expect(plan).toHaveLength(6);
    // The preview draws them; nothing is written yet.
    expect(
      q("[data-create-guides-preview]")?.getAttribute(
        "data-create-guides-preview",
      ),
    ).toBe("6");
    expect(q("[data-create-guides-summary]")?.textContent).toBe(
      "6 guides on page 1",
    );
    expect(await guides(h)).toEqual([]);

    await h.click(q("[data-create-guides-create]")!);
    await h.settle();
    expect(q("[data-create-guides-dialog]")).toBeNull();
    const made = await guides(h);
    expect(
      made
        .map((g) => [g.orientation, Math.round(g.position * 100) / 100])
        .sort(),
    ).toEqual(plan.map((g) => [g.orientation, g.position]).sort());

    // One undo takes them all away.
    await h.act(() => h.registries.commands.invoke("paged.editor.undo"));
    await h.settle();
    expect(await guides(h)).toEqual([]);
  });

  test("gutters that leave no room, or Cancel, create nothing", async () => {
    covers("command:paged.layout.createGuides");
    const h = await mount();
    await h.typeInto(input("Columns Gutter"), "900");
    expect(
      q("[data-create-guides-summary]")?.getAttribute(
        "data-create-guides-summary",
      ),
    ).toBe("invalid");
    expect(q<HTMLButtonElement>("[data-create-guides-create]")?.disabled).toBe(
      true,
    );
    await h.click(q("[data-create-guides-cancel]")!);
    expect(q("[data-create-guides-dialog]")).toBeNull();
    expect(await guides(h)).toEqual([]);
  });
});
