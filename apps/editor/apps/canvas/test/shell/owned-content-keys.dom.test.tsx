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

// Enter and F2 on a selected frame in a document whose module enters its
// text by key (a deck in an application of its own, slide ADR 730): a frame
// another plugin owns is that plugin's first (editor ADR 282, amendment).

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient, type ElementId } from "@paged-media/client";
import {
  useEditContextStack,
  useRegistries,
  useSelection,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { usePathEditMode } from "../../src/ui/usePathEditMode";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

afterEach(() => cleanup());

interface Probe {
  registries: ShellRegistries;
  context: string | null;
  pathEditing: boolean;
  selection: ReturnType<typeof useSelection>;
}
let probe: Probe;
function Capture() {
  usePathEditMode();
  const registries = useRegistries();
  const context = useEditContextStack().active?.type ?? null;
  const selection = useSelection();
  useEffect(() => {
    const pathEditing = selection.pathEditMode;
    probe = { registries, context, pathEditing, selection };
  });
  return null;
}

async function settle() {
  for (let i = 0; i < 10; i++)
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

async function mount() {
  const { worker } = await headlessEngine();
  const client = new CanvasClient({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  const { pageIds } = await client.newBlankDocument(612, 792);
  const frame = async (top: number) => {
    const made = (await client.mutate({
      op: "insertFrame",
      args: { pageId: pageIds[0]!, bounds: [top, 100, top + 80, 260] },
    })) as { payload?: { createdId?: ElementId } };
    return made.payload!.createdId!;
  };
  const [placed, plain] = [await frame(100), await frame(300)];
  await act(async () => {
    render(
      <TestShell client={client} panels={[]} tools={BUILT_IN_TOOLS} modes={[]}>
        <Capture />
      </TestShell>,
    );
  });
  await settle();
  const ran: string[] = [];
  await act(async () => {
    const r = probe.registries;
    r.editContexts.register({
      type: "test.grid",
      entry: "doubleClick",
      label: "Grid",
      matches: () => false,
    });
    r.objectTypes.register({
      type: "test.sheet",
      editContextType: "test.grid",
      bakedFallback: "rectangle",
      matches: (c) => (c.id as { id: string }).id === idOf(placed),
    });
    r.commands.register({
      id: "test.editText",
      title: "Edit text",
      handler: () => void ran.push("text"),
    });
    for (const key of ["enter", "f2"])
      r.keybindings.register({
        key,
        command: "test.editText",
        scope: { editContext: "testDeck" },
      });
  });
  await settle();
  const select = async (id: ElementId) => {
    await act(async () => {
      const ids = await client.setElementSelection([id], "replace");
      probe.selection.setElementSelection(ids);
    });
    await settle();
  };
  const press = async (key: string) => {
    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
    await settle();
  };
  return { placed, plain, ran, select, press };
}

const idOf = (id: ElementId) => (id as { id: string }).id;

test("an owned frame is its plugin's, another the document's", async () => {
  const m = await mount();
  await act(async () =>
    probe.registries.documentContext.set("test.deck", "testDeck"),
  );
  for (const key of ["Enter", "F2"]) {
    await m.select(m.plain);
    await m.press(key);
    expect(m.ran.splice(0), key).toEqual(["text"]);
    expect(probe.context).toBeNull();

    await m.select(m.placed);
    await m.press(key);
    expect(m.ran, key).toEqual([]);
    expect(probe.context, key).toBe("test.grid");
    await m.select(m.plain);
    expect(probe.context).toBeNull();
  }
});

test("without such a document Enter is as it was, and F2 nobody's", async () => {
  const m = await mount();
  await m.select(m.placed);
  await m.press("F2");
  expect(probe.context).toBeNull();
  await m.press("Enter");
  expect(probe.context).toBe("test.grid");
  await m.select(m.plain);
  await m.press("Enter");
  expect(probe.pathEditing).toBe(true);
  expect(m.ran).toEqual([]);
});
