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

// The table cell's context menu (the Direct Layout brief's 08.16), in the
// whole PagedShell over the real engine with the canvas app's text editor
// (`useTextEditing`): the caret in B3 opens the cell's menu, which names
// the row and the column; Insert row below adds a row, undo takes it back;
// Escape leaves the cell for the story caret it was entered from, and the
// menu then is the text's, without the cell's rows.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  CanvasClient,
  type ContentSelection,
  type DocumentHandle,
  type Mutation,
} from "@paged-media/client";
import {
  useContentSelection,
  useDocument,
  useRegistries,
  type ShellRegistries,
} from "@paged-media/shell";
import { formatAddress } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import {
  CANVAS_CONTEXT_MENU_COMMAND,
  CANVAS_CONTEXT_MENU_KEYBINDINGS,
  CanvasContextMenuHost,
} from "../../src/commands/canvas-context-menu";
import {
  TABLE_COMMAND_IDS,
  TEXT_COMMAND_IDS,
  buildTargetCommands,
} from "../../src/commands/target-commands";
import { TextInputSurface } from "../../src/ui/TextInputSurface";
import { useTextEditing } from "../../src/ui/useTextEditing";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { newestStory } from "../panels/fixtures";
import { TestShell } from "../support/test-shell";

afterEach(() => cleanup());

interface Probe {
  registries: ShellRegistries;
  setSelection(sel: ContentSelection | null): void;
  selection(): ContentSelection | null;
}

/** The app's text editing, the target commands and the context menu's
 *  command and keys, as the canvas app registers them. */
function Integration({
  client,
  handle,
  onProbe,
}: {
  client: CanvasClient;
  handle: DocumentHandle;
  onProbe(p: Probe): void;
}) {
  const registries = useRegistries();
  const { setHandle } = useDocument();
  const { contentSelection, setContentSelection, contentSelectionRef } =
    useContentSelection();
  useTextEditing({
    client,
    selection: contentSelection,
    currentSelection: () => contentSelectionRef.current,
    setSelection: setContentSelection,
  });
  useEffect(() => {
    setHandle(handle);
  }, [handle, setHandle]);
  useEffect(() => {
    const ds = [
      CANVAS_CONTEXT_MENU_COMMAND,
      ...buildTargetCommands({
        report: () => {},
        clear: () => {},
        role: () => "editor",
        addressOf: (id) => `${id.kind}:${String(id.id)}`,
      }),
    ].map((c) => registries.commands.register(c));
    const ks = CANVAS_CONTEXT_MENU_KEYBINDINGS.map((k) =>
      registries.keybindings.register(k),
    );
    onProbe({
      registries,
      setSelection: setContentSelection,
      selection: () => contentSelectionRef.current,
    });
    return () => {
      for (const d of [...ds, ...ks]) d.dispose();
    };
  }, [registries, setContentSelection, contentSelectionRef, onProbe]);
  return null;
}

async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** A story of body text with a three-row, two-column table after it. */
async function mount() {
  const { worker } = await headlessEngine();
  const client = new CanvasClient({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  const handle: DocumentHandle = await client.newBlankDocument(612, 792);
  const m = async (mutation: unknown) => {
    const reply = await client.mutate(mutation as Mutation);
    expect(reply.kind).toBe("mutationApplied");
    return reply;
  };
  await m({
    op: "insertTextFrame",
    args: { pageId: handle.pageIds[0], bounds: [72, 72, 400, 500] },
  });
  const storyId = await newestStory(client);
  await m({
    op: "insertText",
    args: { storyId, offset: 0, text: "Rates for the season." },
  });
  const reply = await m({
    op: "insertTable",
    args: { storyId, rows: 3, cols: 2 },
  });
  const created = (reply as { payload: { createdId?: unknown } }).payload
    .createdId as { id?: { table_id?: string } } | null;
  const tableId = created?.id?.table_id;
  if (!tableId) throw new Error("no table");
  let probe: Probe | null = null;
  await act(async () => {
    render(
      <TestShell
        client={client}
        panels={[{ id: "test.left", title: "Left", component: () => null }]}
        modes={[
          {
            id: "design",
            title: "Design",
            icon: "mode-design",
            order: 0,
            slots: { left: "test.left" },
          },
        ]}
        canvasComponent={() => (
          <TextInputSurface
            camera={{ scale: 1, tx: 0, ty: 0 }}
            pageIds={handle.pageIds}
            pageRects={[{ x: 0, y: 0, w: 612, h: 792 }]}
          />
        )}
      >
        <Integration
          client={client}
          handle={handle}
          onProbe={(p) => (probe = p)}
        />
        <CanvasContextMenuHost />
      </TestShell>,
    );
  });
  await settle();
  if (!probe) throw new Error("the integration did not mount");
  const p: Probe = probe;
  const rows = async (): Promise<number | null> => {
    const answer = (await client.send({
      kind: "requestGet",
      payload: {
        address: formatAddress({ kind: "table", id: tableId }),
        path: "tableRowCount",
      },
    } as never)) as {
      kind: string;
      payload?: { value: unknown; error?: string | null };
    };
    const v = answer.payload?.value as { value?: unknown } | number | null;
    const n = typeof v === "number" ? v : v?.value;
    return typeof n === "number" ? n : null;
  };
  return { client, storyId, tableId, probe: p, rows };
}

const menu = () =>
  document.querySelector<HTMLElement>('[data-testid="canvas-context-menu"]');
const row = (command: string) =>
  document.querySelector<HTMLElement>(`[data-command="${command}"]`);
const commandsShown = () =>
  [...document.querySelectorAll<HTMLElement>("[data-command]")].map(
    (el) => el.getAttribute("data-command") ?? "",
  );

/** Shift+F10: the context menu for the keyboard's target. */
async function openFromKeyboard(p: Probe) {
  await act(async () => {
    await p.registries.commands.invoke("paged.edit.contextMenu");
  });
  await settle();
  expect(menu()).not.toBeNull();
}

describe("the table cell's context menu", () => {
  test("DL-08.16 — the caret in B3: the cell's menu names row 3 and column B; Insert row below adds a row and undo removes it; Escape returns to the story caret and the cell's rows are gone", async () => {
    covers(
      "command:paged.table.insertRowBelow",
      "command:paged.table.deleteRow",
    );
    const t = await mount();
    expect(await t.rows()).toBe(3);

    // The caret in the story, then into B3 (row 2, column 1 from zero).
    const storyCaret = { storyId: t.storyId, start: 6, end: 6 };
    await act(async () => t.probe.setSelection({ ...storyCaret }));
    await settle();
    await act(async () =>
      t.probe.setSelection({
        storyId: t.storyId,
        start: 0,
        end: 0,
        cell: { tableId: t.tableId, row: 2, col: 1 },
      } as ContentSelection),
    );
    await settle();

    // The cell's menu: its row and column by name on the destructive rows.
    await openFromKeyboard(t.probe);
    expect(row(TABLE_COMMAND_IDS.deleteRow)?.textContent).toBe("Delete row 3…");
    expect(row(TABLE_COMMAND_IDS.deleteColumn)?.textContent).toBe(
      "Delete column B…",
    );
    expect(row(TEXT_COMMAND_IDS.explainFormatting)).toBeNull();

    // Insert row below: one more row; undo takes it back.
    await act(async () => {
      fireEvent.click(row(TABLE_COMMAND_IDS.insertRowBelow)!);
    });
    await settle();
    expect(menu()).toBeNull();
    expect(await t.rows()).toBe(4);
    expect((await t.client.undo()).kind).toBe("undoApplied");
    await settle();
    expect(await t.rows()).toBe(3);

    // Escape leaves the cell for the story caret it was entered from.
    const surface = document.querySelector<HTMLTextAreaElement>(
      'textarea[data-canvas-surface="text"]',
    )!;
    expect(surface).not.toBeNull();
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    const back = t.probe.selection();
    expect(back).toMatchObject(storyCaret);
    expect(back?.cell ?? null).toBeNull();

    // The menu now is the text's: none of the cell's rows.
    await openFromKeyboard(t.probe);
    expect(row(TEXT_COMMAND_IDS.explainFormatting)).not.toBeNull();
    expect(commandsShown().filter((c) => c.startsWith("paged.table."))).toEqual(
      [],
    );
  });

  test("a cell entered without a caret in its story: Escape leaves the text (ED-1)", async () => {
    const t = await mount();
    await act(async () =>
      t.probe.setSelection({
        storyId: t.storyId,
        start: 0,
        end: 0,
        cell: { tableId: t.tableId, row: 0, col: 0 },
      } as ContentSelection),
    );
    await settle();
    const surface = document.querySelector<HTMLTextAreaElement>(
      'textarea[data-canvas-surface="text"]',
    )!;
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    expect(t.probe.selection()).toBeNull();
  });
});
