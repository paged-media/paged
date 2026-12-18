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

// Keyboard shortcuts (paged.keyboard-shortcuts): every binding in the
// keybinding registry under its command's title, chords that differ only
// by Cmd / Ctrl shown once, then the maintained list of keys bound outside
// the registry.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { nativeKey, prettyKey, SETTINGS_COMMAND } from "@paged-media/shell";

import { KeyboardShortcutsPanel } from "../../src/panels/automation/keyboard-shortcuts-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const rows = (h: PanelHarness<unknown>) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-shortcut-row]")].map((r) =>
    [...r.querySelectorAll("span")].map((s) => s.textContent),
  );

const noop = () => undefined;

describe("Keyboard shortcuts panel", () => {
  test("an empty registry: no command rows, the bindings outside the registry listed", async () => {
    covers("panel:paged.keyboard-shortcuts");
    const h = await mountPanel(KeyboardShortcutsPanel, {
      id: "paged.keyboard-shortcuts",
    });
    expect(h.root.querySelector("[data-shortcut-group]")).toBeNull();
    expect(rows(h)).toEqual([]);
    expect(
      h.root.querySelector('[data-shortcut-adhoc="Undo"]')?.textContent,
    ).toContain(prettyKey("cmd+z"));
    // The page keys are registry bindings now (F-16, ADR 257): listed
    // with the commands, not in the maintained table.
    expect(
      h.root.querySelector('[data-shortcut-adhoc="First page"]'),
    ).toBeNull();
  });

  test("the bindings outside the list are grouped by where they act, the tool holds apart; the lookup opens Settings on Shortcut lookup", async () => {
    covers("panel:paged.keyboard-shortcuts");
    const opened: unknown[] = [];
    const h = await mountPanel(KeyboardShortcutsPanel, {
      id: "paged.keyboard-shortcuts",
      registries: (r) => {
        r.commands.register({
          id: SETTINGS_COMMAND,
          title: "Settings…",
          handler: (_paged: unknown, target?: unknown) => {
            opened.push(target);
          },
        });
      },
    });
    const scope = (name: string) =>
      [
        ...h.root.querySelectorAll(
          `[data-shortcut-scope="${name}"] [data-shortcut-adhoc]`,
        ),
      ].map((r) => r.getAttribute("data-shortcut-adhoc"));
    expect(scope("Text")).toEqual([
      "Undo",
      "Redo",
      "Move the caret (with ⇧ to extend)",
    ]);
    expect(scope("Path editing")).toHaveLength(3);
    expect(scope("Canvas")).toEqual([
      "Leave an edit context, or cancel a gesture",
    ]);
    expect(scope("Tool holds")).toEqual([
      "Pan — spring-loaded Hand",
      "Zoom — spring-loaded",
      "Direct Selection — spring-loaded",
    ]);
    expect(h.root.textContent).not.toContain("Not in the registry");
    await h.click(
      h.root.querySelector<HTMLElement>("[data-shortcuts-lookup]")!,
    );
    expect(opened).toEqual([{ page: "shortcuts" }]);
  });

  test("registered bindings: under the command's title, sorted, Cmd and Ctrl twins once", async () => {
    covers("panel:paged.keyboard-shortcuts");
    const h = await mountPanel(KeyboardShortcutsPanel, {
      id: "paged.keyboard-shortcuts",
      registries: (r) => {
        r.commands.register({
          id: "test.zoom",
          title: "Zoom in",
          handler: noop,
        });
        r.commands.register({
          id: "test.align",
          title: "Align left",
          handler: noop,
        });
        r.keybindings.register({ key: "cmd+=", command: "test.zoom" });
        r.keybindings.register({ key: "ctrl+=", command: "test.zoom" });
        r.keybindings.register({ key: "shift+l", command: "test.align" });
        // A binding whose command is not registered shows its id.
        r.keybindings.register({ key: "f5", command: "test.unregistered" });
      },
    });
    // No category: one "General" context.
    expect(h.root.textContent).toContain("General (3)");
    expect(rows(h)).toEqual([
      ["Align left", prettyKey(nativeKey(["shift+l"]))],
      ["test.unregistered", prettyKey(nativeKey(["f5"]))],
      ["Zoom in", prettyKey(nativeKey(["cmd+=", "ctrl+="]))],
    ]);
  });

  // F-16: the panel is grouped by context, so one chord in two contexts
  // (Cmd+D places an image, and fills down inside a sheet) reads as two
  // contexts rather than a duplicate.
  test("F-16: grouped by context, a chord two contexts share is listed under each", async () => {
    covers("panel:paged.keyboard-shortcuts");
    const h = await mountPanel(KeyboardShortcutsPanel, {
      id: "paged.keyboard-shortcuts",
      registries: (r) => {
        r.commands.register({
          id: "test.place",
          title: "Place image…",
          category: "File",
          handler: noop,
        });
        r.commands.register({
          id: "test.fillDown",
          title: "Fill down",
          category: "Sheet",
          handler: noop,
        });
        r.keybindings.register({ key: "cmd+d", command: "test.place" });
        r.keybindings.register({ key: "cmd+d", command: "test.fillDown" });
      },
    });
    const groups = [
      ...h.root.querySelectorAll<HTMLElement>("[data-shortcut-group]"),
    ].map((g) => [
      g.dataset.shortcutGroup,
      [...g.querySelectorAll("[data-shortcut-row]")].map(
        (r) => r.querySelector("span")?.textContent,
      ),
    ]);
    expect(groups).toEqual([
      ["File", ["Place image…"]],
      ["Sheet", ["Fill down"]],
    ]);
  });

  // PN-351 (fixed): the rows are memoised on views of the registries,
  // which change with them (ADR 229), so a binding a bundle registers while
  // the panel is open (bundles load after the shell mounts, some on
  // demand) appears at once.
  test("PN-351: a binding registered while the panel is open appears in it", async () => {
    covers("panel:paged.keyboard-shortcuts");
    const h = await mountPanel(KeyboardShortcutsPanel, {
      id: "paged.keyboard-shortcuts",
    });
    await h.act(() => {
      h.registries.commands.register({
        id: "test.late",
        title: "Late command",
        handler: noop,
      });
      h.registries.keybindings.register({
        key: "cmd+j",
        command: "test.late",
      });
    });
    expect(rows(h).map((r) => r[0])).toContain("Late command");
  });
});
