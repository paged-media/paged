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

// The Forbidden state (Direct Layout §32), from a profile: the profile
// switches Export PDF off. A forbidden command is not shown greyed: it is
// left out of the menu bar, the context menu, command search, the
// palette's recent commands (a remembered use does not bring it back) and
// the actions bar, and every route that would run it refuses alike: a
// shortcut, a script's or plugin's invoke (its applicability reads
// `absent`), the embedding API, and a bar pin. The profile's rule lifted,
// every route offers and runs it again.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  CanvasContextMenu,
  barPinsOf,
  memoryStorage,
  notifyPalette,
  openCanvasContextMenu,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  EXPORT_PDF_COMMAND,
  assertPermitted,
} from "../../src/embed/permissions";
import { mountShell, settle, type Mounted } from "./shell-fixture";
import { disposeClients } from "./template-fixture";

const RECENTS_KEY = "paged.palette.recents.v1";
const FEATURE = `command:${EXPORT_PDF_COMMAND}` as const;

afterEach(() => {
  cleanup();
  disposeClients();
});

const contextMenu = (
  <CanvasContextMenu
    entries={[
      {
        command: EXPORT_PDF_COMMAND,
        group: "output",
        label: "Export the proof",
      },
    ]}
  />
);

/** Every route to Export PDF: what each shows, and what each runs. */
async function routes(m: Mounted, ran: string[]) {
  const before = ran.length;
  await act(async () => {
    m.root.querySelector("[data-test-canvas]")!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "e",
        metaKey: true,
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
  const shortcut = ran.length > before;
  const invokedBefore = ran.length;
  await act(async () => {
    await m.registries.commands.invoke(EXPORT_PDF_COMMAND);
  });
  const invoke = ran.length > invokedBefore;
  const applicability =
    m.registries.commands.applicability?.(EXPORT_PDF_COMMAND).state ?? null;
  const menu = [...m.root.querySelectorAll("[data-menu-trigger]")].some((t) =>
    /Proofs/.test(t.textContent ?? ""),
  );
  const actionsBar =
    m.root.querySelector(`[data-region-command="${EXPORT_PDF_COMMAND}"]`) !==
    null;
  await act(async () => openCanvasContextMenu(m.scope, 20, 20));
  await settle();
  const contextMenuRow = [
    ...document.querySelectorAll('[role="menuitem"]'),
  ].some((el) => /Export the proof/.test(el.textContent ?? ""));
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await settle();
  // The palette, empty: its recent commands.
  await act(async () => notifyPalette(m.scope, "open"));
  await settle();
  const recent =
    m.root.querySelector(`[data-palette-recent="${EXPORT_PDF_COMMAND}"]`) !==
    null;
  // Searched for by its title.
  const title = m.registries.commands.get(EXPORT_PDF_COMMAND)!.title;
  const input = m.root.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    fireEvent.change(input, { target: { value: title } });
  });
  await settle();
  const search = [...m.root.querySelectorAll("[cmdk-item]")].some(
    (el) => el.textContent?.includes(title) ?? false,
  );
  await act(async () => notifyPalette(m.scope, "close"));
  await settle();
  const pins = barPinsOf(m.scope);
  const pinned: string[] = [];
  const off = pins.register((p) => void pinned.push(p.control));
  const pin = pins.pin(
    {
      control: "exportPdf",
      context: "object",
      label: "Export",
      features: [FEATURE],
    },
    m.registries.features,
  );
  off.dispose();
  let api = true;
  try {
    assertPermitted(m.registries.commands, EXPORT_PDF_COMMAND, "exportPdf");
  } catch {
    api = false;
  }
  return {
    shortcut,
    invoke,
    applicability,
    menu,
    actionsBar,
    contextMenu: contextMenuRow,
    recent,
    search,
    pin: pin && pinned.length === 1,
    api,
  };
}

describe("Forbidden", () => {
  test("DL-S-forbidden — a profile switches Export PDF off: the menu bar, context menu, search, recent commands and actions bar leave it out, and a shortcut, invoke, the embedding API and a bar pin all refuse it; lifted, every route offers and runs it again", async () => {
    covers("command:paged.file.exportPdf");
    // Export was used before: the palette remembers it.
    const storage = memoryStorage();
    storage.setItem(RECENTS_KEY, JSON.stringify([EXPORT_PDF_COMMAND]));
    const m = await mountShell([EXPORT_PDF_COMMAND], {
      storage,
      features: { [FEATURE]: false },
      children: contextMenu,
    });
    // The export needs a document open.
    const handle = await m.client.newBlankDocument(612, 792);
    await act(async () => m.paged.document.setHandle(handle));
    const ran: string[] = [];
    const watching = m.registries.commands.observe((e) => {
      if (e.phase === "started" && e.invocation.id === EXPORT_PDF_COMMAND)
        ran.push(e.invocation.id);
    });
    await act(async () => {
      m.registries.keybindings.register({
        key: "cmd+ctrl+alt+e",
        command: EXPORT_PDF_COMMAND,
      });
      // Its route moves to a menu of its own, so the bar shows whether
      // the editor offers it without opening File.
      for (const item of m.registries.menus.list())
        if (item.command === EXPORT_PDF_COMMAND)
          m.registries.menus.unregister(item.path);
      m.registries.menus.register({
        command: EXPORT_PDF_COMMAND,
        path: "Proofs/Export the proof",
        label: "Export the proof",
      });
    });
    await settle();

    // Forbidden: left out everywhere, refused by every route.
    expect(await routes(m, ran)).toEqual({
      shortcut: false,
      invoke: false,
      applicability: "absent",
      menu: false,
      actionsBar: false,
      contextMenu: false,
      recent: false,
      search: false,
      pin: false,
      api: false,
    });
    expect(ran).toEqual([]);
    // The remembered use is kept, not spent: it returns with the command.
    expect(JSON.parse(storage.getItem(RECENTS_KEY)!)).toEqual([
      EXPORT_PDF_COMMAND,
    ]);

    // The profile's rule lifted: every route offers and runs it.
    await act(async () => m.registries.features.enable(FEATURE));
    await settle();
    const now = await routes(m, ran);
    expect(now).toEqual({
      shortcut: true,
      invoke: true,
      applicability: "here",
      menu: true,
      actionsBar: true,
      contextMenu: true,
      recent: true,
      search: true,
      pin: true,
      api: true,
    });
    expect(ran.length).toBe(2);
    watching.dispose();
    m.unmount();
  });
});
