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

// Text entry with a caret in a story (F-36, SH-3, ADR 234): PagedShell
// over the real engine, the canvas app's text editor (`useTextEditing`)
// and its input surface (`TextInputSurface`). The events an operating
// system's input method produces are synthesised here — `beforeinput`
// (an IME commit, the emoji picker, dictation), the composition events
// (CJK input, dead keys), keydowns carrying Option and AltGr characters,
// `paste`. A real IME cannot be driven by any test; these are the events
// it delivers, in the order a browser delivers them.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import {
  buildTextFormatCommands,
  textDoorOf,
} from "../../src/commands/text-format-commands";
import { caretScreenBox } from "../../src/ui/TextInputSurface";
import { endEmptyListItem } from "../../src/ui/text-editing/empty-list-item";
import {
  composition,
  keydown,
  mountTextEditor as mount,
  typed,
} from "../support/text-editor";

afterEach(() => cleanup());

describe("text entry with a caret in a story", () => {
  test("a caret takes keyboard focus for the input surface; focus that drops to nothing comes back", async () => {
    const t = await mount();
    expect(document.activeElement).not.toBe(t.surface());
    await t.caretAt(0);
    expect(document.activeElement).toBe(t.surface());
    // A script's blur (or a click on a panel's background) drops focus to
    // the page; the live caret takes it back.
    await act(async () => t.surface().blur());
    await t.settle();
    expect(document.activeElement).toBe(t.surface());
  });

  test("a caret that goes away hands keyboard focus back to the canvas viewport the surface sits in", async () => {
    const t = await mount();
    await t.caretAt(0);
    expect(document.activeElement).toBe(t.surface());
    const viewport = t.surface().closest('[data-canvas-surface="viewport"]');
    expect(viewport, "the surface is laid over the canvas viewport").not.toBe(
      null,
    );
    await act(async () => t.probe.setSelection(null));
    await t.settle();
    // Not the caretless textarea: there the arrows and Backspace would
    // stay the text field's, and the selected frame would not nudge.
    expect(document.activeElement).toBe(viewport);
  });

  test("SH-3 (F-36): text an input method commits (insertText) lands in the story, emoji included", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    const commit = typed("insertText", "é–@");
    await t.dispatch(t.surface(), commit);
    expect(commit.defaultPrevented).toBe(true);
    await t.storyIs(`é–@${before}`);
    // The caret advanced by the UTF-8 length (é is two bytes, – three).
    expect(t.probe.selection()?.start).toBe(6);
    await t.dispatch(t.surface(), typed("insertText", "😀"));
    await t.storyIs(`é–@😀${before}`);
    expect(t.probe.selection()?.start).toBe(10);
    // The textarea itself never holds the text.
    expect(t.surface().value).toBe("");
  });

  test("SH-3 (F-36): a composition stays the input method's until committed: no binding fires, nothing is typed, then the commit lands", async () => {
    const t = await mount();
    let fired = 0;
    t.probe.registries.commands.register({
      id: "test.composition.chord",
      title: "chord",
      handler: () => void fired++,
    });
    t.probe.registries.keybindings.register({
      key: "ctrl+q",
      command: "test.composition.chord",
    });
    await t.caretAt(0);
    const before = await t.story();

    await t.dispatch(t.surface(), composition("compositionstart", ""));
    // The keys of the composition: isComposing, and keyCode 229 for the
    // key that started it.
    await t.dispatch(
      t.surface(),
      keydown({ key: "q", ctrlKey: true, isComposing: true }),
    );
    await t.dispatch(
      t.surface(),
      keydown({ key: "q", ctrlKey: true, keyCode: 229 }),
    );
    await t.dispatch(t.surface(), keydown({ key: "Enter", isComposing: true }));
    expect(fired).toBe(0);
    // The marked text shows in the surface while it composes.
    t.surface().value = "にほ";
    await t.dispatch(t.surface(), typed("insertCompositionText", "にほ"));
    expect(t.surface().getAttribute("data-composing")).toBe("true");
    expect(await t.story()).toBe(before);

    await t.dispatch(t.surface(), composition("compositionend", "日本"));
    await t.storyIs(`日本${before}`);
    expect(t.surface().value).toBe("");
    // Outside a composition the chord is a shortcut again (the control).
    await t.dispatch(t.surface(), keydown({ key: "q", ctrlKey: true }));
    expect(fired).toBe(1);
  });

  test("a dead key composes its accent: ´ then e is é", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    await t.dispatch(t.surface(), composition("compositionstart", ""));
    t.surface().value = "´";
    await t.dispatch(t.surface(), typed("insertCompositionText", "´"));
    await t.dispatch(t.surface(), composition("compositionend", "é"));
    await t.storyIs(`é${before}`);
  });

  test("UXI-T21 — a CJK composition lands once at the caret; while it composes no shortcut, tool key or Escape acts @feat:stories-text.text.insert @level:edge", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    const undoBefore = (await t.client.undoLog(0)).undoLen;
    const toolBefore = t.probe.tool().effectiveTool;
    await t.dispatch(t.surface(), composition("compositionstart", ""));
    // The romaji keys of the composition: never the Selection tool.
    await t.dispatch(t.surface(), keydown({ key: "v", isComposing: true }));
    await t.dispatch(t.surface(), keydown({ key: "v", keyCode: 229 }));
    expect(t.probe.tool().effectiveTool).toBe(toolBefore);
    t.surface().value = "にほん";
    await t.dispatch(t.surface(), typed("insertCompositionText", "にほん"));
    expect(await t.story()).toBe(before);
    // The commit, then the browser's own `input` for it with the text still
    // in the textarea (Firefox's order): typed once, not twice.
    await t.dispatch(t.surface(), composition("compositionend", "日本"));
    t.surface().value = "日本";
    await t.dispatch(
      t.surface(),
      new InputEvent("input", {
        inputType: "insertCompositionText",
        data: "日本",
        bubbles: true,
      }),
    );
    await t.storyIs(`日本${before}`);
    expect(t.surface().value).toBe("");
    // UTF-8: 日本 is six bytes.
    expect(t.probe.selection()?.start).toBe(6);
    expect((await t.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
  });

  test("UXI-T22 — a dead-key sequence (´ then e) types é exactly once @feat:stories-text.text.insert @level:edge", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    await t.dispatch(t.surface(), composition("compositionstart", ""));
    t.surface().value = "´";
    await t.dispatch(t.surface(), typed("insertCompositionText", "´"));
    await t.dispatch(t.surface(), composition("compositionend", "é"));
    // An echo with the textarea already emptied by the commit.
    await t.dispatch(
      t.surface(),
      new InputEvent("input", { inputType: "insertText", bubbles: true }),
    );
    await t.storyIs(`é${before}`);
    // The next key types normally (the echo guard is spent).
    await t.dispatch(t.surface(), typed("insertText", "x"));
    await t.storyIs(`éx${before}`);
  });

  test("UXI-T32 — Escape during a composition is the input method's: the caret and the text editing stay @feat:stories-text.caret-selection @level:edge", async () => {
    const t = await mount();
    await t.caretAt(2);
    const before = await t.story();
    await t.dispatch(t.surface(), composition("compositionstart", ""));
    t.surface().value = "かな";
    await t.dispatch(t.surface(), typed("insertCompositionText", "かな"));
    const esc = keydown({ key: "Escape", isComposing: true });
    await t.dispatch(t.surface(), esc);
    expect(t.probe.arbiter.resolutionOf(esc)?.tier).toBe("ime");
    expect(esc.defaultPrevented).toBe(false);
    // Still editing: the caret is where it was, focus on the surface.
    expect(t.probe.selection()?.start).toBe(2);
    expect(document.activeElement).toBe(t.surface());
    expect(await t.story()).toBe(before);
    // The IME cancelled its composition: nothing to commit.
    await t.dispatch(t.surface(), composition("compositionend", ""));
    expect(await t.story()).toBe(before);
    // Outside a composition, Escape leaves the text (ED-1).
    const leave = keydown({ key: "Escape" });
    await t.dispatch(t.surface(), leave);
    expect(t.probe.arbiter.resolutionOf(leave)?.id).toBe("paged.textEditing");
    await t.settle();
    expect(t.probe.selection()).toBeNull();
  });

  test("a composition the caret left mid-way is dropped, never typed where the caret went (UXI-TXT-007)", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    await t.dispatch(t.surface(), composition("compositionstart", ""));
    t.surface().value = "にほ";
    await t.dispatch(t.surface(), typed("insertCompositionText", "にほ"));
    // A click elsewhere in the story moves the caret mid-composition.
    await t.caretAt(4);
    await t.dispatch(t.surface(), composition("compositionend", "日本"));
    await t.settle();
    expect(await t.story()).toBe(before);
    expect(t.surface().value).toBe("");
    // The next composition, begun here, lands.
    await t.dispatch(t.surface(), composition("compositionstart", ""));
    await t.dispatch(t.surface(), composition("compositionend", "語"));
    await t.storyIs(`${before.slice(0, 4)}語${before.slice(4)}`);
  });

  test("the input surface sits at the caret through the whole camera transform, the view's rotation included (UXI-TXT-008)", () => {
    const caret = {
      pageId: "p1",
      xPt: 100,
      topPt: 50,
      heightPt: 12,
    } as never;
    const pages = [{ x: 0, y: 0, w: 612, h: 792 }];
    const flat = caretScreenBox(
      caret,
      { scale: 2, tx: 10, ty: 20 },
      ["p1"] as never,
      pages,
    );
    expect(flat).toEqual({ left: 210, top: 120, height: 24, rotation: 0 });
    // A quarter turn clockwise: doc (100, 50) lands at (-50·2, 100·2) + t.
    const turned = caretScreenBox(
      caret,
      { scale: 2, tx: 300, ty: 20, rotation: Math.PI / 2 },
      ["p1"] as never,
      pages,
    )!;
    expect(turned.left).toBeCloseTo(300 - 100, 6);
    expect(turned.top).toBeCloseTo(20 + 200, 6);
    expect(turned.rotation).toBeCloseTo(Math.PI / 2, 9);
  });

  test("Option and AltGr characters type, from the surface and from anywhere that types nothing", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    // On the surface: the keydown (Option+- on macOS) is the browser's,
    // which then delivers the character as input.
    const option = keydown({ key: "–", altKey: true });
    await t.dispatch(t.surface(), option);
    expect(option.defaultPrevented).toBe(false);
    await t.dispatch(t.surface(), typed("insertText", "–"));
    await t.storyIs(`–${before}`);
    // Focus on the page (a click left it there): the keydown types, and
    // focus returns to the surface. AltGr reports Ctrl+Alt.
    await act(async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      document.body.dispatchEvent(
        keydown({ key: "@", ctrlKey: true, altKey: true }),
      );
    });
    await t.storyIs(`–@${before}`);
    expect(document.activeElement).toBe(t.surface());
    // Cmd and plain Ctrl chords never type.
    await t.dispatch(document.body, keydown({ key: "b", metaKey: true }));
    await t.dispatch(document.body, keydown({ key: "b", ctrlKey: true }));
    expect(await t.story()).toBe(`–@${before}`);
  });

  test("paste puts the clipboard's plain text into the story at the caret", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/plain" ? "Pasted " : ""),
      },
    });
    await t.dispatch(t.surface(), paste);
    expect(paste.defaultPrevented).toBe(true);
    await t.storyIs(`Pasted ${before}`);
  });

  test("picking a drawing tool ends the text selection, so Enter is the tool's (a Pen path commits) and not a paragraph break", async () => {
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    await act(async () => t.probe.tool().setBaseTool("paged.tool.pen"));
    await t.settle();
    expect(t.probe.selection()).toBeNull();
    // Enter no longer reaches the story.
    await t.dispatch(document.body, keydown({ key: "Enter" }));
    await t.settle();
    expect(await t.story()).toBe(before);
  });

  test("the caret survives the tools that work with text and a spring-loaded hold", async () => {
    const t = await mount();
    await t.caretAt(0);
    for (const id of [
      "paged.tool.type",
      "paged.tool.select",
      "paged.tool.eyedropper",
    ]) {
      await act(async () => t.probe.tool().setBaseTool(id));
      await t.settle();
      expect(t.probe.selection(), id).not.toBeNull();
    }
    // Held Space: the Hand comes and goes as a suspend, never a switch.
    await act(async () => t.probe.tool().setBaseTool("paged.tool.type"));
    await act(async () => t.probe.tool().pushOverride("paged.tool.pen"));
    await t.settle();
    expect(t.probe.selection()).not.toBeNull();
    await act(async () => t.probe.tool().popOverride("paged.tool.pen"));
    await t.settle();
    expect(t.probe.selection()).not.toBeNull();
  });

  test("Enter is a paragraph break, Shift+Enter a forced line break, Tab a tab character", async () => {
    covers("keybinding:tab→paged.view.toggleChrome");
    const t = await mount();
    await t.caretAt(0);
    const before = await t.story();
    const tab = keydown({ key: "Tab" });
    await t.dispatch(t.surface(), tab);
    expect(tab.defaultPrevented).toBe(true);
    await t.storyIs(`\t${before}`);
    await t.dispatch(t.surface(), keydown({ key: "Enter", shiftKey: true }));
    await t.storyIs(`\t\u2028${before}`);
    await t.dispatch(t.surface(), keydown({ key: "Enter" }));
    await t.storyIs(`\t\u2028\n${before}`);
  });

  test("Enter in an empty list item ends the list, indents and all", async () => {
    const t = await mount();
    await t.caretAt(0);
    await t.dispatch(t.surface(), keydown({ key: "Enter" }));
    await t.caretAt(0);
    const at = () => t.probe.selection()!;
    const door = textDoorOf({ client: t.client, getSelection: at });
    await door.format([
      {
        path: "paragraphListType",
        value: { type: "text", value: "BulletList" },
      },
      { path: "paragraphLeftIndent", value: { type: "length", value: 36 } },
      {
        path: "paragraphFirstLineIndent",
        value: { type: "length", value: -18 },
      },
    ]);
    expect(await door.read("paragraphListType")).toBe("BulletList");
    expect(await endEmptyListItem(t.client, at())).toBe(true);
    expect(await door.read("paragraphListType")).toBe("NoList");
    expect((await door.read("paragraphLeftIndent")) ?? 0).toBe(0);
    // No list, or a paragraph with text: Enter is Enter.
    expect(await endEmptyListItem(t.client, at())).toBe(false);
    await t.caretAt(3);
    expect(await endEmptyListItem(t.client, at())).toBe(false);
  });

  test("Cmd+B between keys takes its place among them, however fast they come", async () => {
    const t = await mount();
    await t.caretAt(0);
    const { commands } = t.probe.registries;
    const deps = {
      client: t.client,
      getSelection: () => t.probe.selection(),
    };
    for (const command of buildTextFormatCommands(
      deps,
      (said) => expect(said).toBe(""),
      () => {},
    ))
      commands.register(command);
    const input = (data: string) =>
      t.surface().dispatchEvent(typed("insertText", data));
    const bold = () => void commands.invoke("paged.text.bold");
    // All of it in one turn of the event loop.
    await act(async () => {
      for (const c of "a ") input(c);
      bold();
      for (const c of "B ") input(c);
      bold();
      bold();
      bold();
      for (const c of "c ") input(c);
      bold();
      t.surface().dispatchEvent(keydown({ key: "Enter" }));
      for (const c of "D") input(c);
    });
    await t.settle();
    const reply = await t.client.send({
      kind: "requestStoryContent",
      payload: { storyId: t.scene.storyId },
    });
    const paragraphs =
      (reply.kind === "storyContentResult" &&
        reply.payload.content?.paragraphs) ||
      [];
    const runs = paragraphs
      .slice(0, 2)
      .map((p) => p.runs.map((r) => [r.text, r.fontStyle === "Bold"]));
    expect(runs[0]).toEqual([
      ["a ", false],
      ["B ", true],
      ["c ", false],
    ]);
    expect(runs[1]![0]).toEqual(["D", true]);
  });

  test("a key pressed before the render that follows a selection set from outside acts on that selection", async () => {
    // A panel, Find or a script sets a range; the key that follows can
    // arrive before React has rendered it. Delete then took one character
    // at the old caret instead of the range.
    const t = await mount();
    await t.caretAt(0);
    await t.dispatch(t.surface(), typed("insertText", "X"));
    await t.storyIs(`X${t.scene.text}`);
    expect(t.probe.selection()?.start).toBe(1);
    // One act: the selection's render is flushed only after the key.
    await act(async () => {
      t.probe.setSelection({
        storyId: t.scene.storyId,
        start: 1,
        end: 1 + "Hello ".length,
        affinity: false,
      });
      t.surface().dispatchEvent(keydown({ key: "Delete" }));
    });
    await t.settle();
    await t.storyIs(`X${t.scene.text.slice("Hello ".length)}`);
    expect(t.probe.selection()).toMatchObject({ start: 1, end: 1 });
  });
});
