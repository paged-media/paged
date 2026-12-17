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

// The command palette's rows (UX audit F-16, F-25): the right column is
// the command's chord, never its id; the Ask action says when there is no
// AI service before it is chosen.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, test } from "bun:test";

import { CommandPalette, notifyPalette } from "../../src/chrome/CommandPalette";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "../../src/components/ui/popover";
import { escapeArbiterOf } from "../../src/interaction/escape-arbiter";
import { detachedEditorScope } from "../../src/state/editor-scope";
import {
  resetAiAvailability,
  setAiAvailability,
} from "../../src/ai/availability";
import type { CommandRegistry } from "../../src/registries/command";
import type { KeybindingRegistry } from "../../src/registries/keybinding";
import {
  RegistriesProvider,
  useRegistries,
} from "../../src/state/registries-context";

let commands: CommandRegistry | null = null;
let keybindings: KeybindingRegistry | null = null;

function Grab() {
  const r = useRegistries();
  useEffect(() => {
    commands = r.commands;
    keybindings = r.keybindings;
  });
  return null;
}

function mount() {
  render(
    <RegistriesProvider getEditor={() => null}>
      <Grab />
      <CommandPalette />
    </RegistriesProvider>,
  );
  act(() => {
    commands!.register({
      id: "t.bound",
      title: "Bound command",
      category: "Test",
      handler: () => undefined,
    });
    commands!.register({
      id: "t.unbound",
      title: "Unbound command",
      category: "Test",
      handler: () => undefined,
    });
    keybindings!.register({ key: "shift+b", command: "t.bound" });
  });
}

const row = (id: string) =>
  document.body.querySelector<HTMLElement>(`[cmdk-item][data-value="${id}"]`);

afterEach(() => {
  act(() => notifyPalette(detachedEditorScope(), "close"));
  cleanup();
  resetAiAvailability();
  commands = null;
  keybindings = null;
});

describe("command palette rows", () => {
  test("F-16: a row shows its chord, and never the command id", async () => {
    setAiAvailability("available");
    mount();
    act(() => notifyPalette(detachedEditorScope(), "open"));
    const bound = await waitFor(() => {
      const el = row("t.bound");
      if (!el) throw new Error("no row");
      return el;
    });
    expect(
      bound.querySelector("[data-palette-chord]")?.textContent,
    ).toBeTruthy();
    expect(bound.textContent).not.toContain("t.bound");
    const unbound = row("t.unbound")!;
    expect(unbound.querySelector("[data-palette-chord]")).toBeNull();
    expect(unbound.textContent).not.toContain("t.unbound");
  });

  // Direct Layout MN-2 (the brief's 13.05): asking the assistant is its
  // own explicit action, never what "no results" falls back to.
  test('a prompt with no match says "No results.", and asking stays the footer\'s explicit action', async () => {
    setAiAvailability("available");
    const asked: unknown[] = [];
    mount();
    act(() => {
      commands!.register({
        id: "paged.ai.ask",
        title: "Ask",
        handler: (_paged, query) => void asked.push(query),
      });
      notifyPalette(detachedEditorScope(), "open");
    });
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no input");
      return el;
    });
    act(() => {
      fireEvent.change(input, {
        target: { value: "Make every chapter title one size larger" },
      });
    });
    await waitFor(() => {
      if (!document.body.querySelector("[cmdk-empty]"))
        throw new Error("no empty state");
    });
    const ai = document.body.querySelector<HTMLElement>("[data-palette-ai]")!;
    // Not a result: outside the list, so no Enter on the list reaches it.
    expect(ai.closest("[cmdk-list]")).toBeNull();
    expect(ai.hasAttribute("cmdk-item")).toBe(false);
    expect(ai.getAttribute("aria-disabled")).toBe("false");
    expect(asked).toEqual([]);
    act(() => {
      fireEvent.click(ai);
    });
    expect(asked).toEqual(["Make every chapter title one size larger"]);
  });

  test("F-25: with no AI service the Ask action says so and runs nothing", async () => {
    setAiAvailability("unavailable");
    let asked = 0;
    mount();
    act(() => {
      commands!.register({
        id: "paged.ai.ask",
        title: "Ask",
        handler: () => void asked++,
      });
      notifyPalette(detachedEditorScope(), "open");
    });
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no input");
      return el;
    });
    act(() => {
      fireEvent.change(input, {
        target: { value: "make the heading larger please" },
      });
    });
    const ai = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>("[data-palette-ai]");
      if (!el) throw new Error("no Ask action");
      return el;
    });
    expect(ai.getAttribute("aria-disabled")).toBe("true");
    expect(ai.querySelector("[data-palette-ai-unavailable]")).not.toBeNull();
    fireEvent.click(ai);
    expect(asked).toBe(0);
  });

  // Issue #32: on the real-Chrome lane Escape left the palette open. The
  // palette relied on Radix's Escape, which belongs to whichever dismissable
  // layer registered last and listens on the document, after the window's
  // capture listeners: a layer that opened after the palette (a tooltip
  // whose delay ran out under a resting pointer, a toast) took the press,
  // and the palette never heard it. The late layer here is a popover that
  // leaves the focus where it is, as a tooltip does. The palette is now a handler of the
  // Escape arbiter (ADR 1207), which hears every Escape typed in its editor.
  test("UXI-T23 — Escape closes the palette whichever layer Radix holds on top, and focus returns to the opener (issue #32) @feat:editor-shell.command-palette @level:edge", async () => {
    setAiAvailability("available");
    let showLayer: (on: boolean) => void = () => {};
    function LateLayer() {
      const [on, setOn] = useState(false);
      useEffect(() => {
        showLayer = setOn;
      }, []);
      if (!on) return null;
      return (
        <Popover open>
          <PopoverAnchor asChild>
            <span>anchor</span>
          </PopoverAnchor>
          <PopoverContent
            data-late-layer
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            hint
          </PopoverContent>
        </Popover>
      );
    }
    render(
      <RegistriesProvider getEditor={() => null}>
        <Grab />
        <button type="button" data-opener>
          opener
        </button>
        <CommandPalette />
        <LateLayer />
      </RegistriesProvider>,
    );
    const opener = document.body.querySelector<HTMLElement>("[data-opener]")!;
    act(() => opener.focus());
    act(() => notifyPalette(detachedEditorScope(), "open"));
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no input");
      return el;
    });
    // A layer that opened after the palette: Radix's top layer now.
    act(() => showLayer(true));
    await waitFor(() => {
      if (!document.body.querySelector("[data-late-layer]"))
        throw new Error("no late layer");
    });
    const press = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      input.dispatchEvent(press);
    });
    await waitFor(() => {
      if (document.body.querySelector("[cmdk-input]"))
        throw new Error("the palette is still open");
    });
    expect(escapeArbiterOf(detachedEditorScope()).resolutionOf(press)).toEqual({
      id: "paged.palette",
      tier: "palette",
      outcome: "handled",
    });
    // Focus is back where the palette was opened from.
    await waitFor(() => {
      if (document.activeElement !== opener)
        throw new Error("focus did not return to the opener");
    });
  });
});
