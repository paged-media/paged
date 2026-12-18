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

// Command search over the real inspector and the real engine (Direct
// Layout MN-2; the brief's chapter 02, task 2, and study 11.37). "leading"
// finds the Leading field first, ahead of the leading commands; Enter
// moves focus to that field in Properties with its value unchanged and
// nothing written; a host whose feature rules leave out the style editors
// finds no style result and no way into one; Escape puts the selection
// back as it was.

import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";
import {
  CommandPalette,
  notifyPalette,
  type ShellRegistries,
} from "@paged-media/shell";

import {
  buildTextFormatCommands,
  TEXT_FORMAT_KEYBINDINGS,
} from "../../src/commands/text-format-commands";
import { TEXT_FORMAT_MENU_ITEMS } from "../../src/commands/text-format-state";
import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { registerSearchProviders } from "../../src/search/register";
import { FIELDS_SEARCH_PROVIDER } from "../../src/search/fields";
import { STYLES_SEARCH_PROVIDER } from "../../src/search/styles";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(() => {
  unmountAll();
});

type H = PanelHarness<RichScene>;

/** Properties with the palette beside it, as the cockpit has both. */
function PropertiesWithSearch() {
  return (
    <>
      <PropertiesPanel />
      <CommandPalette />
    </>
  );
}

/** The rules of an embed that leaves out the style editors. */
const NO_STYLE_EDITORS = [
  "panel:paged.style-options",
  "panel:paged.paragraph-styles",
  "panel:paged.character-styles",
  "panel:paged.object-styles",
] as const;

async function mount(restrict: boolean): Promise<H> {
  const h = await mountPanel(PropertiesWithSearch, {
    id: "paged.properties",
    scene: richScene,
    registries: (r: ShellRegistries) => {
      if (restrict) r.features.disable([...NO_STYLE_EDITORS]);
    },
  });
  await h.act(() => {
    // The full editor's leading commands compete for the query.
    for (const c of buildTextFormatCommands(
      { client: h.client, getSelection: () => null },
      () => undefined,
      () => undefined,
    ))
      h.registries.commands.register(c);
    for (const m of TEXT_FORMAT_MENU_ITEMS) h.registries.menus.register(m);
    for (const k of TEXT_FORMAT_KEYBINDINGS)
      h.registries.keybindings.register(k);
    registerSearchProviders(h.registries, () => h.client);
  });
  return h;
}

const leadingInput = () =>
  document.body.querySelector<HTMLInputElement>(
    '[data-properties-panel] [data-properties-section="character"] [data-control="characterLeading"] input',
  );
const paletteInput = () =>
  document.body.querySelector<HTMLInputElement>("[cmdk-input]");

const LEADING = `search:${FIELDS_SEARCH_PROVIDER}:characterLeading`;

/** The rows the palette shows, best first. */
const shown = () =>
  [...document.body.querySelectorAll<HTMLElement>("[cmdk-item]")]
    .filter((el) => !el.closest("[hidden]"))
    .map((el) => el.getAttribute("data-value") ?? "");

async function search(h: H, query: string, expected = LEADING) {
  await h.act(() => notifyPalette(h.scope, "open"));
  const input = await waitFor(() => {
    const el = paletteInput();
    if (!el) throw new Error("no palette");
    return el;
  });
  act(() => {
    fireEvent.change(input, { target: { value: query } });
  });
  // The providers answer when the palette opens; the styles ask the engine.
  await waitFor(() => {
    if (!shown().includes(expected)) throw new Error(`no ${expected} yet`);
  });
  await h.settle();
  return input;
}

describe("command search: the inspector's fields", () => {
  for (const restrict of [false, true])
    test(`DL-11.37 — "leading" ${restrict ? "in an embed without the style editors" : "in the full editor"}: the first result focuses the Leading field, its value unchanged, nothing written${restrict ? ", and no result opens a style editor" : ""}`, async () => {
      covers("panel:paged.properties");
      const h = await mount(restrict);
      await h.caret(h.scene.storyId, 3);
      await waitFor(() => {
        if (!leadingInput()) throw new Error("no Leading field");
      });
      const before = leadingInput()!.value;
      const at = `storyRange:${h.scene.storyId}@3..3`;
      const modelBefore = await h.get(at, "characterLeading");
      const caretBefore = JSON.stringify(
        h.paged.contentSelection?.contentSelection,
      );
      const mark = h.mark();

      const input = await search(h, "leading");
      const rows = shown();
      expect(rows[0]).toBe(LEADING);
      // The leading commands are found too, after the field.
      expect(rows).toContain("paged.text.increaseLeading");
      if (restrict) {
        expect(
          rows.some((v) => v.startsWith(`search:${STYLES_SEARCH_PROVIDER}:`)),
        ).toBe(false);
        expect(
          document.body.querySelector('[data-palette-secondary="options"]'),
        ).toBeNull();
        expect(rows.some((v) => v.includes("style-options"))).toBe(false);
      }

      act(() => {
        fireEvent.keyDown(input, { key: "Enter" });
      });
      await waitFor(() => expect(paletteInput()).toBeNull());
      await waitFor(() => {
        if (document.activeElement !== leadingInput())
          throw new Error("the Leading field has no focus yet");
      });
      await h.settle();
      // Focus alone writes nothing: the model's value is as it was, and
      // the field shows it again once focus moves on (an unset leading
      // reads "Auto"; the focused field offers its number to type over).
      expect(h.mutations(mark)).toEqual([]);
      expect(await h.get(at, "characterLeading")).toEqual(modelBefore);
      act(() => leadingInput()!.blur());
      await h.settle();
      expect(leadingInput()!.value).toBe(before);
      expect(h.mutations(mark)).toEqual([]);
      expect(JSON.stringify(h.paged.contentSelection?.contentSelection)).toBe(
        caretBefore,
      );
    });

  test("a field whose section the selection does not show says what is missing", async () => {
    const h = await mount(false);
    await search(h, "leading");
    const row = document.body.querySelector<HTMLElement>(
      `[cmdk-item][data-value="${LEADING}"]`,
    )!;
    // Greyed, yet reachable by the arrows (ADR 1218, amendment of
    // 2026-12-18): cmdk skips an aria-disabled row.
    expect(row.hasAttribute("data-palette-greyed")).toBe(true);
    expect(row.getAttribute("aria-disabled")).not.toBe("true");
    expect(row.querySelector("[data-palette-why]")?.textContent).toBe(
      "Place a text caret or select text first.",
    );
  });

  test("a paragraph style found by search applies where the caret is, saying what it changes", async () => {
    const h = await mount(false);
    await h.caret(h.scene.storyId, 3);
    const value = `search:${STYLES_SEARCH_PROVIDER}:paragraph:${h.scene.paragraphStyle}`;
    await search(h, "heading", value);
    const row = document.body.querySelector<HTMLElement>(
      `[cmdk-item][data-value="${value}"]`,
    )!;
    expect(row.querySelector("[data-palette-detail]")?.textContent).toBe(
      "Paragraph style · changes the selected paragraphs",
    );
    const mark = h.mark();
    act(() => {
      fireEvent.click(row);
    });
    await waitFor(() => expect(h.mutations(mark).length).toBe(1));
    await h.settle();
    expect(
      await h.get(
        `storyRange:${h.scene.storyId}@3..3`,
        "appliedParagraphStyle",
      ),
    ).toEqual({ type: "text", value: h.scene.paragraphStyle });
  });

  // The selected words are addressed in story characters. A content
  // offset counts UTF-8 bytes, so past "ö" (one character, two bytes) it is
  // one more than the character it stands at.
  test("a character style found by search applies to the selected words, past a non-ASCII letter", async () => {
    const h = await mount(false);
    const storyId = h.scene.storyId;
    // "Hello world" becomes "Hellö world".
    await h.mutate({
      op: "deleteRange",
      args: { storyId, start: 4, end: 5 },
    } as never);
    await h.mutate({
      op: "insertText",
      args: { storyId, offset: 4, text: "ö" },
    } as never);
    // "world": content 7–12, story characters 6–11.
    await h.selectText(storyId, 7, 12);
    const value = `search:${STYLES_SEARCH_PROVIDER}:character:${h.scene.characterStyle}`;
    await search(h, "bold", value);
    const row = document.body.querySelector<HTMLElement>(
      `[cmdk-item][data-value="${value}"]`,
    )!;
    const mark = h.mark();
    act(() => {
      fireEvent.click(row);
    });
    await waitFor(() => expect(h.mutations(mark).length).toBe(1));
    await h.settle();
    const style = (a: number, b: number) =>
      h.get(`storyRange:${storyId}@${a}..${b}`, "appliedCharacterStyle");
    const bold = { type: "text", value: h.scene.characterStyle };
    expect(await style(6, 11)).toEqual(bold);
    // "S", the second paragraph's first character.
    expect(await style(11, 12)).not.toEqual(bold);
  });

  test("Escape closes the palette and puts the selection back as it was", async () => {
    const h = await mount(false);
    await h.caret(h.scene.storyId, 3);
    const caretBefore = JSON.stringify(
      h.paged.contentSelection?.contentSelection,
    );
    const input = await search(h, "leading");
    // The selection moves while the palette is open (a collaborator, a
    // script): Escape puts back the one the palette was opened over.
    await h.selectText(h.scene.storyId, 0, 2);
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await waitFor(() => expect(paletteInput()).toBeNull());
    await h.settle();
    expect(JSON.stringify(h.paged.contentSelection?.contentSelection)).toBe(
      caretBefore,
    );
  });
});
