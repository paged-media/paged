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

// What the header's Export and the document row's Undo and Redo say when
// they do not apply (editor ADR 1218, amendment of 2026-12-24): with no
// document, and with a document but no step. Real commands, real engine.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import { useDocument, useRegistries } from "@paged-media/shell";

import { buildAppCommands } from "../../src/commands/app";
import type { AppCommandHandlers } from "../../src/commands/app";
import { EDIT_MENU_ITEMS } from "../../src/commands/app/edit";
import { onDocumentStepsChange } from "../../src/commands/app/undo-steps";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { apply } from "../panels/fixtures";
import { TestShell } from "../support/test-shell";

afterEach(() => cleanup());

const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 5));
  });

const UNDO = '[data-dl-history="paged.editor.undo"]';
const REDO = '[data-dl-history="paged.editor.redo"]';
const EXPORT = "[data-dl-export-primary]";

async function mount(open: boolean) {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = open ? await client.newBlankDocument(612, 792) : null;
  function EditCommands() {
    const { commands, menus } = useRegistries();
    const { setHandle } = useDocument();
    useEffect(() => {
      if (handle) setHandle(handle);
    }, [setHandle]);
    useEffect(() => {
      const off = [
        ...buildAppCommands({
          undo: () => void client.undo(),
          redo: () => void client.redo(),
          onUndoStepsChange: (listener: () => void) => ({
            dispose: onDocumentStepsChange(client, listener),
          }),
        } as unknown as AppCommandHandlers)
          .filter((c) => c.id.startsWith("paged.editor."))
          .map((c) => commands.register(c)),
        ...EDIT_MENU_ITEMS.filter((r) =>
          r.command.startsWith("paged.editor."),
        ).map((r) => menus.register(r)),
      ];
      return () => {
        for (const d of off) d.dispose();
      };
    }, [commands, menus]);
    return null;
  }
  let root!: HTMLElement;
  await act(async () => {
    root = render(
      <TestShell client={client} panels={[]} tools={[]} modes={[]}>
        <EditCommands />
      </TestShell>,
    ).container;
  });
  await settle();
  const button = (selector: string) =>
    root.querySelector<HTMLButtonElement>(selector)!;
  /** Why the button does not apply, from its description; null when it does. */
  const why = (selector: string) => {
    const el = button(selector);
    if (el.getAttribute("aria-disabled") !== "true") return null;
    const id = el.getAttribute("aria-describedby");
    return (id && document.getElementById(id)?.textContent) || "(no reason)";
  };
  return { client, handle, button, why };
}

describe("the document's actions say why they do not apply", () => {
  test("with nothing open: open a document first", async () => {
    const { why } = await mount(false);
    for (const b of [UNDO, REDO, EXPORT])
      expect({ b, why: why(b) }).toEqual({ b, why: "Open a document first." });
  });

  test("Undo and Redo follow the document's steps, and undoing the last one keeps the focus", async () => {
    const { client, handle, button, why } = await mount(true);
    expect(why(EXPORT)).toBeNull();
    expect(why(UNDO)).toBe("Nothing to undo.");
    expect(why(REDO)).toBe("Nothing to redo.");

    await act(async () => {
      await apply(client, {
        op: "insertFrame",
        args: { pageId: handle!.pageIds[0]!, bounds: [10, 10, 60, 60] },
      } as never);
    });
    await settle();
    expect(why(UNDO)).toBeNull();
    expect(why(REDO)).toBe("Nothing to redo.");

    button(UNDO).focus();
    await act(async () => void fireEvent.click(button(UNDO)));
    await settle();
    expect(why(UNDO)).toBe("Nothing to undo.");
    expect(why(REDO)).toBeNull();
    expect(document.activeElement).toBe(button(UNDO));
  });
});
