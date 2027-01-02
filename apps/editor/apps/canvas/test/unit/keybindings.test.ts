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

// The canvas app's keybinding tables (APP_KEYBINDINGS, SELECT_ALL_,
// OBJECT_ and INSERT_KEYBINDINGS), registered the way main.tsx registers
// them, and resolved through the registry's own dispatch rule:
//
//   · each binding fires its command where it applies (an open document,
//     no caret, nothing else owning the key);
//   · each guarded key goes quiet where the key means something else (a
//     caret, path-edit mode, the Page tool, a drawing tool's rubber band,
//     a marquee, a plugin edit context, a focused text field);
//   · every Cmd binding has its Ctrl twin (the registry has no `mod`);
//   · Place (Cmd+D, unguarded) yields to a context's guarded Cmd+D.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";
import {
  createCommandRegistry,
  createKeybindingRegistry,
  type KeybindingContribution,
} from "@paged-media/shell";

import {
  DECK_CONTEXT,
  SLIDE_KEYBINDINGS,
  SLIDE_NORMAL_VIEW_KEYS,
} from "@paged-media/slide";

import { APP_KEYBINDINGS } from "../../src/commands/app";
import { ofApplication } from "../../src/commands/app/file";
import {
  PAGED_FILE_SAVE_AS,
  PAGED_FILE_SAVE_COPY,
} from "../../src/commands/app/ids";
import { INSERT_KEYBINDINGS } from "../../src/commands/insert";
import { OBJECT_KEYBINDINGS } from "../../src/commands/object";
import { SELECT_ALL_KEYBINDINGS } from "../../src/commands/select-all";
import { VIEW_KEYBINDINGS } from "../../src/commands/view-commands";
import { TEXT_FORMAT_KEYBINDINGS } from "../../src/commands/text-format-commands";

const TABLES: KeybindingContribution[] = [
  ...APP_KEYBINDINGS,
  ...SELECT_ALL_KEYBINDINGS,
  ...OBJECT_KEYBINDINGS,
  ...INSERT_KEYBINDINGS,
  ...VIEW_KEYBINDINGS,
];

/** A key event from a registered combo. `cmd+shift+]` is reported with
 *  `key` "]" here; the `}` twin covers layouts that report the shifted
 *  glyph. */
function press(combo: string) {
  const parts = combo.toLowerCase().split("+");
  const key = parts.pop()!;
  const has = (...m: string[]) => parts.some((p) => m.includes(p));
  return {
    key,
    metaKey: has("cmd", "meta"),
    ctrlKey: has("ctrl", "control"),
    altKey: has("alt", "option"),
    shiftKey: has("shift"),
  };
}

/** The editor state the predicates read: an open one-page document at
 *  the root, no caret, Selection in hand, nothing being drawn. */
const AT_ROOT = {
  document: { handle: { pageCount: 1 } },
  editContext: null,
  contentSelection: { contentSelection: null },
  selection: { pathEditMode: false },
  tool: { effectiveTool: "paged.tool.select" },
  overlaySignals: { toolPreview: null, marqueeRect: null },
};
type State = typeof AT_ROOT;
const at = (patch: Partial<Record<keyof State, unknown>>) =>
  ({ ...AT_ROOT, ...patch }) as unknown;

/** The registry's own dispatch rule over `bindings`, in registration
 *  order (the window listener is attached to a stub and never used). */
function resolveBinding(
  bindings: readonly KeybindingContribution[],
  event: ReturnType<typeof press> & { code?: string },
  state: () => unknown,
) {
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = new EventTarget();
  try {
    const r = createKeybindingRegistry(createCommandRegistry(() => null));
    for (const b of bindings) r.register(b);
    const won = r.resolve(event, state());
    r.dispose();
    return won;
  } finally {
    (globalThis as { window?: unknown }).window = previous;
  }
}

const fires = (combo: string, state: unknown = AT_ROOT) =>
  resolveBinding(TABLES, press(combo), () => state)?.command ?? null;

/** The DOM the Cmd+A guard asks (`document.activeElement instanceof
 *  HTMLElement`): focus on the page body unless a test moves it. */
class FakeElement {
  tagName = "BODY";
  isContentEditable = false;
  type = "";
  attrs: Record<string, string> = {};
  hasAttribute(name: string): boolean {
    return name in this.attrs;
  }
}
const focus = (patch: Partial<FakeElement>) =>
  stubGlobal("document", {
    activeElement: Object.assign(new FakeElement(), patch),
  });

beforeEach(() => {
  stubGlobal("HTMLElement", FakeElement);
  focus({});
});
afterEach(() => unstubAllGlobals());

describe("every app binding fires its command at the document root", () => {
  test("the plus key zooms in where it is a key of its own (a German keyboard), and through Shift when nothing else is bound there", () => {
    covers(
      "keybinding:cmd+plus→paged.view.zoomIn",
      "keybinding:ctrl+plus→paged.view.zoomIn",
    );
    const plus = (mods: { meta?: boolean; ctrl?: boolean; shift?: boolean }) =>
      resolveBinding(
        TABLES,
        {
          key: "+",
          metaKey: mods.meta ?? false,
          ctrlKey: mods.ctrl ?? false,
          altKey: false,
          shiftKey: mods.shift ?? false,
          // The key right of "ü" on a German keyboard; the US "]" key.
          code: "BracketRight",
        },
        () => AT_ROOT,
      )?.command ?? null;
    // The typed "+" names the zoom, not Bring forward on the US "]" key.
    expect(plus({ meta: true })).toBe("paged.view.zoomIn");
    expect(plus({ ctrl: true })).toBe("paged.view.zoomIn");
  });

  test("zoom, open, save and print", () => {
    covers(
      "keybinding:cmd+p→paged.file.print",
      "keybinding:ctrl+p→paged.file.print",
      "keybinding:cmd+o→paged.file.openIdml",
      "keybinding:ctrl+o→paged.file.openIdml",
      "keybinding:cmd+=→paged.view.zoomIn",
      "keybinding:ctrl+=→paged.view.zoomIn",
      "keybinding:cmd+-→paged.view.zoomOut",
      "keybinding:ctrl+-→paged.view.zoomOut",
      "keybinding:cmd+s→paged.file.savePaged",
      "keybinding:ctrl+s→paged.file.savePaged",
      "keybinding:cmd+shift+s→paged.file.saveCopy",
      "keybinding:ctrl+shift+s→paged.file.saveCopy",
    );
    for (const mod of ["cmd", "ctrl"]) {
      expect(fires(`${mod}+=`)).toBe("paged.view.zoomIn");
      expect(fires(`${mod}+-`)).toBe("paged.view.zoomOut");
      expect(fires(`${mod}+o`)).toBe("paged.file.openIdml");
      expect(fires(`${mod}+s`)).toBe("paged.file.savePaged");
      expect(fires(`${mod}+p`)).toBe("paged.file.print");
      expect(fires(`${mod}+shift+s`)).toBe("paged.file.saveCopy");
    }
    // Unguarded: they work with no document and with a caret too.
    expect(fires("cmd+s", null)).toBe("paged.file.savePaged");
    expect(
      fires("cmd+=", at({ contentSelection: { contentSelection: {} } })),
    ).toBe("paged.view.zoomIn");
  });

  test("arrange and group", () => {
    covers(
      "keybinding:cmd+shift+]→paged.object.bringToFront",
      "keybinding:ctrl+shift+]→paged.object.bringToFront",
      "keybinding:cmd+shift+}→paged.object.bringToFront",
      "keybinding:ctrl+shift+}→paged.object.bringToFront",
      "keybinding:cmd+]→paged.object.bringForward",
      "keybinding:ctrl+]→paged.object.bringForward",
      "keybinding:cmd+[→paged.object.sendBackward",
      "keybinding:ctrl+[→paged.object.sendBackward",
      "keybinding:cmd+shift+[→paged.object.sendToBack",
      "keybinding:ctrl+shift+[→paged.object.sendToBack",
      "keybinding:cmd+shift+{→paged.object.sendToBack",
      "keybinding:ctrl+shift+{→paged.object.sendToBack",
      "keybinding:cmd+g→paged.object.group",
      "keybinding:ctrl+g→paged.object.group",
      "keybinding:cmd+shift+g→paged.object.ungroup",
      "keybinding:ctrl+shift+g→paged.object.ungroup",
    );
    for (const mod of ["cmd", "ctrl"]) {
      expect(fires(`${mod}+shift+]`)).toBe("paged.object.bringToFront");
      expect(fires(`${mod}+shift+}`)).toBe("paged.object.bringToFront");
      expect(fires(`${mod}+]`)).toBe("paged.object.bringForward");
      expect(fires(`${mod}+[`)).toBe("paged.object.sendBackward");
      expect(fires(`${mod}+shift+[`)).toBe("paged.object.sendToBack");
      expect(fires(`${mod}+shift+{`)).toBe("paged.object.sendToBack");
      expect(fires(`${mod}+g`)).toBe("paged.object.group");
      expect(fires(`${mod}+shift+g`)).toBe("paged.object.ungroup");
    }
  });

  test("delete and nudge", () => {
    covers(
      "keybinding:backspace→paged.object.delete",
      "keybinding:delete→paged.object.delete",
      "keybinding:arrowleft→paged.object.nudgeLeft",
      "keybinding:arrowright→paged.object.nudgeRight",
      "keybinding:arrowup→paged.object.nudgeUp",
      "keybinding:arrowdown→paged.object.nudgeDown",
      "keybinding:shift+arrowleft→paged.object.nudgeLeftLarge",
      "keybinding:shift+arrowright→paged.object.nudgeRightLarge",
      "keybinding:shift+arrowup→paged.object.nudgeUpLarge",
      "keybinding:shift+arrowdown→paged.object.nudgeDownLarge",
    );
    expect(fires("backspace")).toBe("paged.object.delete");
    expect(fires("delete")).toBe("paged.object.delete");
    for (const [dir, Dir] of [
      ["left", "Left"],
      ["right", "Right"],
      ["up", "Up"],
      ["down", "Down"],
    ]) {
      expect(fires(`arrow${dir}`)).toBe(`paged.object.nudge${Dir}`);
      expect(fires(`shift+arrow${dir}`)).toBe(`paged.object.nudge${Dir}Large`);
    }
  });

  test("select all and place", () => {
    covers(
      "keybinding:cmd+a→paged.edit.selectAll",
      "keybinding:ctrl+a→paged.edit.selectAll",
      "keybinding:cmd+d→paged.insert.placeImage",
      "keybinding:ctrl+d→paged.insert.placeImage",
    );
    for (const mod of ["cmd", "ctrl"]) {
      expect(fires(`${mod}+a`)).toBe("paged.edit.selectAll");
      expect(fires(`${mod}+d`)).toBe("paged.insert.placeImage");
    }
  });
});

describe("guarded keys go quiet where the key means something else", () => {
  const caret = at({ contentSelection: { contentSelection: { offset: 2 } } });
  const pathEdit = at({
    selection: { pathEditMode: true, selectedAnchors: [0] },
  });
  const noPoint = at({
    selection: { pathEditMode: true, selectedAnchors: [] },
  });
  const pageTool = at({ tool: { effectiveTool: "paged.tool.page" } });
  const drawing = at({
    overlaySignals: { toolPreview: { kind: "rect" }, marqueeRect: null },
  });
  const marquee = at({
    overlaySignals: { toolPreview: null, marqueeRect: [0, 0, 10, 10] },
  });
  const inSheet = at({ editContext: { type: "sheet" } });

  test("Backspace / Delete: a caret, path-edit mode, the Page tool, an edit context", () => {
    covers(
      "keybinding:backspace→paged.object.delete",
      "keybinding:delete→paged.object.delete",
    );
    for (const state of [caret, pathEdit, pageTool, inSheet]) {
      expect(fires("backspace", state)).toBeNull();
      expect(fires("delete", state)).toBeNull();
    }
    // A rubber band does not own Delete, nor do points none is chosen of.
    expect(fires("delete", drawing)).toBe("paged.object.delete");
    expect(fires("delete", noPoint)).toBe("paged.object.delete");
  });

  test("the arrows: a caret, path-edit mode, a drawing tool's rubber band, a marquee, an edit context", () => {
    covers(
      "keybinding:arrowleft→paged.object.nudgeLeft",
      "keybinding:shift+arrowdown→paged.object.nudgeDownLarge",
    );
    for (const state of [caret, pathEdit, drawing, marquee, inSheet]) {
      expect(fires("arrowleft", state)).toBeNull();
      expect(fires("shift+arrowdown", state)).toBeNull();
    }
    // The Page tool does not own the arrows.
    expect(fires("arrowleft", pageTool)).toBe("paged.object.nudgeLeft");
    expect(fires("arrowleft", noPoint)).toBe("paged.object.nudgeLeft");
  });

  test("Cmd+A: no document, an edit context, or a focused text field", () => {
    covers(
      "keybinding:cmd+a→paged.edit.selectAll",
      "keybinding:ctrl+a→paged.edit.selectAll",
    );
    expect(fires("cmd+a", at({ document: { handle: null } }))).toBeNull();
    expect(
      fires("cmd+a", at({ document: { handle: { pageCount: 0 } } })),
    ).toBeNull();
    expect(fires("ctrl+a", inSheet)).toBeNull();

    for (const field of [
      { tagName: "INPUT", type: "text" },
      { tagName: "INPUT", type: "search" },
      { tagName: "INPUT", type: "number" },
      { tagName: "TEXTAREA" },
      { tagName: "DIV", isContentEditable: true },
    ]) {
      focus(field);
      expect({ field, fires: fires("cmd+a") }).toEqual({ field, fires: null });
    }
    // A checkbox, a select or a button: Cmd+A means the page.
    for (const notText of [
      { tagName: "INPUT", type: "checkbox" },
      { tagName: "SELECT" },
      { tagName: "BUTTON" },
    ]) {
      focus(notText);
      expect(fires("cmd+a")).toBe("paged.edit.selectAll");
    }
  });

  test("the arrange, group, zoom and save chords are not guarded", () => {
    for (const combo of [
      "cmd+]",
      "cmd+g",
      "cmd+shift+g",
      "cmd+=",
      "cmd+s",
      "cmd+d",
    ]) {
      const b = TABLES.find((k) => k.key === combo);
      expect({ combo, when: b?.when }).toEqual({ combo, when: undefined });
    }
  });
});

describe("the tables as a whole", () => {
  test("every Cmd binding has its Ctrl twin to the same command, and back", () => {
    const sig = new Set(TABLES.map((k) => `${k.key}→${k.command}`));
    const missing: string[] = [];
    for (const k of TABLES) {
      const parts = k.key.split("+");
      if (parts.includes("cmd"))
        if (!sig.has(`${k.key.replace("cmd", "ctrl")}→${k.command}`))
          missing.push(k.key);
      if (parts.includes("ctrl"))
        if (!sig.has(`${k.key.replace("ctrl", "cmd")}→${k.command}`))
          missing.push(k.key);
    }
    // Ctrl+Y redoes (`undoChordOf`), so Outline has no Ctrl twin.
    expect(missing).toEqual(["cmd+y"]);
  });

  test("no key+command pair is registered twice (INV-REG-3)", () => {
    const seen = new Map<string, number>();
    for (const k of TABLES) {
      const s = `${k.key}→${k.command}`;
      seen.set(s, (seen.get(s) ?? 0) + 1);
    }
    expect([...seen].filter(([, n]) => n > 1)).toEqual([]);
  });

  test("one key fans out only to one command in these tables", () => {
    const byKey = new Map<string, Set<string>>();
    for (const k of TABLES) {
      const s = byKey.get(k.key) ?? new Set<string>();
      s.add(k.command);
      byKey.set(k.key, s);
    }
    expect(
      [...byKey].filter(([, cmds]) => cmds.size > 1).map(([k]) => k),
    ).toEqual([]);
  });

  test("in an application of its own files the key is Save as…, and Save a copy… has none", () => {
    covers(
      "keybinding:cmd+shift+s→paged.file.saveAs",
      "keybinding:ctrl+shift+s→paged.file.saveAs",
    );
    const keys = (of: readonly KeybindingContribution[], command: string) =>
      of.filter((k) => k.command === command).map((k) => k.key);
    const both = ["cmd+shift+s", "ctrl+shift+s"];
    expect(keys(APP_KEYBINDINGS, PAGED_FILE_SAVE_COPY)).toEqual(both);
    expect(keys(APP_KEYBINDINGS, PAGED_FILE_SAVE_AS)).toEqual([]);
    const own = ofApplication(APP_KEYBINDINGS);
    expect(keys(own, PAGED_FILE_SAVE_COPY)).toEqual([]);
    expect(keys(own, PAGED_FILE_SAVE_AS)).toEqual(both);
    expect(own).toHaveLength(APP_KEYBINDINGS.length);
  });

  test("Place yields Cmd+D to a context's guarded binding, and keeps it elsewhere", () => {
    covers("keybinding:cmd+d→paged.insert.placeImage");
    const fillDown: KeybindingContribution = {
      key: "cmd+d",
      command: "media.paged.sheet.command.fillDown",
      when: (s) =>
        (s as { editContext?: { type?: string } } | null)?.editContext?.type ===
        "sheet",
    };
    const all = [...TABLES, fillDown];
    const inSheet = at({ editContext: { type: "sheet" } });
    expect(resolveBinding(all, press("cmd+d"), () => inSheet)?.command).toBe(
      "media.paged.sheet.command.fillDown",
    );
    expect(resolveBinding(all, press("cmd+d"), () => AT_ROOT)?.command).toBe(
      "paged.insert.placeImage",
    );
  });

  test("paged.slide's keys are chords the editor leaves free", () => {
    covers(
      "keybinding:alt+cmd+n→media.paged.slide.command.newSlide",
      "keybinding:cmd+arrowup→media.paged.slide.command.moveSlideUp",
    );
    const slide: KeybindingContribution[] = SLIDE_KEYBINDINGS.map(
      ([key, command]) => ({ key, command, when: () => true }),
    );
    const taken = new Set(TABLES.map((k) => k.key));
    for (const { key, command } of slide) {
      // No app binding on the chord, at the root or anywhere else.
      expect(taken.has(key), key).toBe(false);
      expect(fires(key), key).toBeNull();
      // Registered after the app's tables, the chord is the slide verb's.
      expect(
        resolveBinding([...TABLES, ...slide], press(key), () => AT_ROOT)
          ?.command,
      ).toBe(command);
    }
    // The object keys stay the object's: plain Backspace deletes the
    // selection, a plain arrow nudges it.
    expect(
      resolveBinding([...TABLES, ...slide], press("backspace"), () => AT_ROOT)
        ?.command,
    ).toBe("paged.object.delete");
    expect(
      resolveBinding([...TABLES, ...slide], press("arrowup"), () => AT_ROOT)
        ?.command,
    ).not.toContain("media.paged.slide");
  });

  // Editor ADR 307: inside a deck (the slide bundle's document context)
  // PowerPoint's Normal-view keys outrank the host's binding on the same
  // key; outside one the host's keys are untouched.
  test("in a deck, Cmd/Ctrl+M, Cmd/Ctrl+D and PageUp/PageDown are PowerPoint's; outside one they stay the host's", () => {
    covers(
      "keybinding:cmd+m→media.paged.slide.command.newSlide",
      "keybinding:cmd+d→media.paged.slide.command.duplicateSlide",
      "keybinding:cmd+d→paged.edit.duplicate",
      "keybinding:pageup→media.paged.slide.command.previousSlide",
      "keybinding:pagedown→media.paged.slide.command.nextSlide",
    );
    // `busy`: an object is selected, or a caret stands in a text.
    const tables = (busy: boolean): KeybindingContribution[] =>
      SLIDE_NORMAL_VIEW_KEYS.map((k) => ({
        key: k.key,
        command: k.command,
        scope: { editContext: DECK_CONTEXT },
        when: () => (busy ? !k.noSelection : !k.busy),
      }));
    const all = [...TABLES, ...tables(false)];
    const inDeck = at({ documentContext: DECK_CONTEXT } as never);
    const runs = (key: string, busy: boolean) =>
      resolveBinding([...TABLES, ...tables(busy)], press(key), () => inDeck)
        ?.command;
    for (const k of SLIDE_NORMAL_VIEW_KEYS) {
      if (!k.busy) expect(runs(k.key, false), k.key).toBe(k.command);
      if (!k.noSelection) expect(runs(k.key, true), k.key).toBe(k.command);
    }
    // Cmd+D copies the slide, or the selected object.
    for (const key of ["cmd+d", "ctrl+d"]) {
      expect(runs(key, false)).toBe("media.paged.slide.command.duplicateSlide");
      expect(runs(key, true)).toBe("paged.edit.duplicate");
    }
    // Outside a deck: Place keeps Cmd+D, the page keys page.
    expect(resolveBinding(all, press("cmd+d"), () => AT_ROOT)?.command).toBe(
      "paged.insert.placeImage",
    );
    expect(
      resolveBinding(all, press("pagedown"), () => AT_ROOT)?.command,
    ).not.toContain("media.paged.slide");
    // A frame-level context above the deck (a sheet entered on a slide)
    // takes the scope away.
    const inSheet = at({
      documentContext: DECK_CONTEXT,
      editContext: { type: "sheet" },
    } as never);
    expect(
      resolveBinding(all, press("cmd+m"), () => inSheet)?.command,
    ).not.toBe("media.paged.slide.command.newSlide");
  });

  // Finding SH-9 (UX F-16), fixed: Cmd+0 and Cmd+1 (Zoom to 100%) worked
  // through a canvas hook, not the registry, so the View menu showed no
  // chord for them and a plugin could not see or rebind them. F-31 (ADR
  // 257) gave Cmd+0 InDesign's meaning, Fit page; Fit document moved to
  // the chord InDesign gives its whole-pasteboard view.
  test("SH-9 (F-16), F-31: the fits and Zoom to 100% are registry bindings, on InDesign's chords", () => {
    covers(
      "command:paged.view.zoomFit",
      "command:paged.view.zoom100",
      "command:paged.view.fitPage",
      "command:paged.view.fitSpread",
      "command:paged.view.fitSelection",
      "keybinding:cmd+0→paged.view.fitPage",
      "keybinding:ctrl+0→paged.view.fitPage",
      "keybinding:alt+cmd+0→paged.view.fitSpread",
      "keybinding:alt+ctrl+0→paged.view.fitSpread",
      "keybinding:alt+cmd+=→paged.view.fitSelection",
      "keybinding:alt+ctrl+=→paged.view.fitSelection",
      "keybinding:alt+shift+cmd+0→paged.view.zoomFit",
      "keybinding:alt+shift+ctrl+0→paged.view.zoomFit",
      "keybinding:cmd+1→paged.view.zoom100",
      "keybinding:ctrl+1→paged.view.zoom100",
    );
    expect(fires("cmd+0")).toBe("paged.view.fitPage");
    expect(fires("ctrl+0")).toBe("paged.view.fitPage");
    expect(fires("alt+cmd+0")).toBe("paged.view.fitSpread");
    expect(fires("alt+ctrl+0")).toBe("paged.view.fitSpread");
    expect(fires("alt+cmd+=")).toBe("paged.view.fitSelection");
    expect(fires("alt+ctrl+=")).toBe("paged.view.fitSelection");
    expect(fires("alt+shift+cmd+0")).toBe("paged.view.zoomFit");
    expect(fires("alt+shift+ctrl+0")).toBe("paged.view.zoomFit");
    expect(fires("cmd+1")).toBe("paged.view.zoom100");
    expect(fires("ctrl+1")).toBe("paged.view.zoom100");
  });

  // F-16 (ADR 257): the page keys lived in a canvas hook as well.
  test("F-16: the page keys are registry bindings", () => {
    covers(
      "command:paged.view.firstPage",
      "command:paged.view.previousPage",
      "command:paged.view.nextPage",
      "command:paged.view.lastPage",
      "keybinding:home→paged.view.firstPage",
      "keybinding:pageup→paged.view.previousPage",
      "keybinding:pagedown→paged.view.nextPage",
      "keybinding:end→paged.view.lastPage",
    );
    expect(fires("home")).toBe("paged.view.firstPage");
    expect(fires("pageup")).toBe("paged.view.previousPage");
    expect(fires("pagedown")).toBe("paged.view.nextPage");
    expect(fires("end")).toBe("paged.view.lastPage");
  });

  // Navigation history (UXI-CAM-016; editor ADR "Navigation history and
  // one current page"): InDesign's Go Back / Go Forward chords, and the
  // bare page keys still page.
  test("Go back and Go forward are Cmd/Ctrl+PageUp and PageDown, apart from the page keys", () => {
    covers(
      "command:paged.view.navigateBack",
      "command:paged.view.navigateForward",
      "keybinding:cmd+pageup→paged.view.navigateBack",
      "keybinding:ctrl+pageup→paged.view.navigateBack",
      "keybinding:cmd+pagedown→paged.view.navigateForward",
      "keybinding:ctrl+pagedown→paged.view.navigateForward",
    );
    expect(fires("cmd+pageup")).toBe("paged.view.navigateBack");
    expect(fires("ctrl+pageup")).toBe("paged.view.navigateBack");
    expect(fires("cmd+pagedown")).toBe("paged.view.navigateForward");
    expect(fires("ctrl+pagedown")).toBe("paged.view.navigateForward");
    expect(fires("pageup")).toBe("paged.view.previousPage");
    expect(fires("pagedown")).toBe("paged.view.nextPage");
    // Arrange keeps Cmd+[ / ], the text verbs Alt+← / →.
    expect(fires("cmd+[")).not.toBe("paged.view.navigateBack");
    expect(fires("cmd+]")).not.toBe("paged.view.navigateForward");
  });
});

describe("the View menu's chords (editor ADR 287)", () => {
  test("each fires its command, the Mac's Option and Shift glyphs included", () => {
    covers(
      "keybinding:cmd+y→paged.view.outline",
      "keybinding:alt+shift+cmd+y→paged.view.overprintPreview",
      "keybinding:alt+shift+ctrl+y→paged.view.overprintPreview",
      "keybinding:alt+cmd+y→paged.view.pixelPreview",
      "keybinding:alt+ctrl+y→paged.view.pixelPreview",
      "keybinding:cmd+'→paged.view.showGrid",
      "keybinding:ctrl+'→paged.view.showGrid",
      "keybinding:shift+cmd+'→paged.view.snapToGrid",
      "keybinding:shift+ctrl+'→paged.view.snapToGrid",
      "keybinding:cmd+u→paged.view.smartGuides",
      "keybinding:ctrl+u→paged.view.smartGuides",
      "keybinding:shift+cmd+1→paged.view.resetRotation",
      "keybinding:shift+ctrl+1→paged.view.resetRotation",
    );
    for (const k of VIEW_KEYBINDINGS) {
      expect({ key: k.key, fired: fires(k.key) }).toEqual({
        key: k.key,
        fired: k.command,
      });
    }
    // What a Mac reports: Option changes the letter, Shift the digit and
    // the quote — the physical key still matches.
    const real = (
      key: string,
      code: string,
      mods: { meta?: boolean; alt?: boolean; shift?: boolean },
    ) =>
      resolveBinding(
        TABLES,
        {
          key,
          code,
          metaKey: !!mods.meta,
          ctrlKey: false,
          altKey: !!mods.alt,
          shiftKey: !!mods.shift,
        } as ReturnType<typeof press>,
        () => AT_ROOT,
      )?.command ?? null;
    expect(real("Á", "KeyY", { meta: true, alt: true, shift: true })).toBe(
      "paged.view.overprintPreview",
    );
    expect(real("¥", "KeyY", { meta: true, alt: true })).toBe(
      "paged.view.pixelPreview",
    );
    expect(real("!", "Digit1", { meta: true, shift: true })).toBe(
      "paged.view.resetRotation",
    );
    expect(real('"', "Quote", { meta: true, shift: true })).toBe(
      "paged.view.snapToGrid",
    );
    // Cmd+1 without Shift stays 100 %.
    expect(real("1", "Digit1", { meta: true })).toBe("paged.view.zoom100");
  });
});

describe("the text-format chords (paged.text.*)", () => {
  const ALL = [...TABLES, ...TEXT_FORMAT_KEYBINDINGS];
  const textFires = (combo: string, state: unknown) =>
    resolveBinding(ALL, press(combo), () => state)?.command ?? null;
  const caret = at({ contentSelection: { contentSelection: { offset: 2 } } });

  test("a caret or a range makes Cmd/Ctrl+B, I, U and the InDesign chords the verbs", () => {
    covers(
      "keybinding:cmd+b→paged.text.bold",
      "keybinding:ctrl+b→paged.text.bold",
      "keybinding:cmd+i→paged.text.italic",
      "keybinding:cmd+u→paged.text.underline",
      "keybinding:shift+cmd+l→paged.text.alignLeft",
      "keybinding:shift+cmd+j→paged.text.justify",
      "keybinding:alt+shift+cmd+=→paged.text.subscript",
      "keybinding:shift+cmd+>→paged.text.growFont",
    );
    for (const mod of ["cmd", "ctrl"]) {
      expect(textFires(`${mod}+b`, caret)).toBe("paged.text.bold");
      expect(textFires(`${mod}+i`, caret)).toBe("paged.text.italic");
      expect(textFires(`${mod}+u`, caret)).toBe("paged.text.underline");
      expect(textFires(`${mod}+shift+k`, caret)).toBe("paged.text.allCaps");
      expect(textFires(`${mod}+shift+h`, caret)).toBe("paged.text.smallCaps");
      expect(textFires(`${mod}+shift+l`, caret)).toBe("paged.text.alignLeft");
      expect(textFires(`${mod}+shift+c`, caret)).toBe("paged.text.alignCenter");
      expect(textFires(`${mod}+shift+r`, caret)).toBe("paged.text.alignRight");
      expect(textFires(`${mod}+shift+j`, caret)).toBe("paged.text.justify");
      expect(textFires(`${mod}+shift+/`, caret)).toBe(
        "paged.text.strikethrough",
      );
      expect(textFires(`${mod}+shift+?`, caret)).toBe(
        "paged.text.strikethrough",
      );
      expect(textFires(`${mod}+shift+=`, caret)).toBe("paged.text.superscript");
      expect(textFires(`${mod}+alt+shift+=`, caret)).toBe(
        "paged.text.subscript",
      );
      expect(textFires(`${mod}+shift+.`, caret)).toBe("paged.text.growFont");
      expect(textFires(`${mod}+shift+>`, caret)).toBe("paged.text.growFont");
      expect(textFires(`${mod}+shift+,`, caret)).toBe("paged.text.shrinkFont");
      expect(textFires(`${mod}+shift+<`, caret)).toBe("paged.text.shrinkFont");
    }
  });

  test("without a text selection they are not the page's: Cmd+B does nothing and Cmd+U is still Smart Guides", () => {
    covers("keybinding:cmd+u→paged.view.smartGuides");
    expect(textFires("cmd+b", AT_ROOT)).toBeNull();
    expect(textFires("cmd+shift+l", AT_ROOT)).toBeNull();
    expect(textFires("cmd+u", AT_ROOT)).toBe("paged.view.smartGuides");
    expect(textFires("ctrl+u", AT_ROOT)).toBe("paged.view.smartGuides");
    // With text selected the narrower claim wins the chord.
    expect(textFires("cmd+u", caret)).toBe("paged.text.underline");
  });

  test("no document, an edit context or a focused form field keeps the chord quiet; the canvas's text surface does not", () => {
    const inSheet = at({
      contentSelection: { contentSelection: {} },
      editContext: { type: "sheet" },
    });
    expect(textFires("cmd+b", inSheet)).toBeNull();
    expect(
      textFires(
        "cmd+b",
        at({
          document: { handle: null },
          contentSelection: { contentSelection: {} },
        }),
      ),
    ).toBeNull();
    for (const field of [
      { tagName: "INPUT", type: "text" },
      { tagName: "TEXTAREA" },
      { tagName: "SELECT" },
      { tagName: "DIV", isContentEditable: true },
    ]) {
      focus(field);
      expect({ field, fires: textFires("cmd+b", caret) }).toEqual({
        field,
        fires: null,
      });
    }
    // The canvas's own text input is where the text is typed.
    focus({ tagName: "TEXTAREA", attrs: { "data-canvas-surface": "text" } });
    expect(textFires("cmd+b", caret)).toBe("paged.text.bold");
  });

  test("each chord fires its verb, Cmd and Ctrl alike", () => {
    covers(
      "keybinding:cmd+b→paged.text.bold",
      "keybinding:ctrl+b→paged.text.bold",
      "keybinding:cmd+i→paged.text.italic",
      "keybinding:ctrl+i→paged.text.italic",
      "keybinding:cmd+u→paged.text.underline",
      "keybinding:ctrl+u→paged.text.underline",
      "keybinding:shift+cmd+/→paged.text.strikethrough",
      "keybinding:shift+ctrl+/→paged.text.strikethrough",
      "keybinding:shift+cmd+?→paged.text.strikethrough",
      "keybinding:shift+ctrl+?→paged.text.strikethrough",
      "keybinding:shift+cmd+k→paged.text.allCaps",
      "keybinding:shift+ctrl+k→paged.text.allCaps",
      "keybinding:shift+cmd+h→paged.text.smallCaps",
      "keybinding:shift+ctrl+h→paged.text.smallCaps",
      "keybinding:shift+cmd+=→paged.text.superscript",
      "keybinding:shift+ctrl+=→paged.text.superscript",
      "keybinding:alt+shift+cmd+=→paged.text.subscript",
      "keybinding:alt+shift+ctrl+=→paged.text.subscript",
      "keybinding:shift+cmd+l→paged.text.alignLeft",
      "keybinding:shift+ctrl+l→paged.text.alignLeft",
      "keybinding:shift+cmd+c→paged.text.alignCenter",
      "keybinding:shift+ctrl+c→paged.text.alignCenter",
      "keybinding:shift+cmd+r→paged.text.alignRight",
      "keybinding:shift+ctrl+r→paged.text.alignRight",
      "keybinding:shift+cmd+j→paged.text.justify",
      "keybinding:shift+ctrl+j→paged.text.justify",
      "keybinding:shift+cmd+.→paged.text.growFont",
      "keybinding:shift+ctrl+.→paged.text.growFont",
      "keybinding:shift+cmd+>→paged.text.growFont",
      "keybinding:shift+ctrl+>→paged.text.growFont",
      "keybinding:shift+cmd+,→paged.text.shrinkFont",
      "keybinding:shift+ctrl+,→paged.text.shrinkFont",
      "keybinding:shift+cmd+<→paged.text.shrinkFont",
      "keybinding:shift+ctrl+<→paged.text.shrinkFont",
    );
    for (const k of TEXT_FORMAT_KEYBINDINGS) {
      expect(textFires(k.key, caret), k.key).toBe(k.command);
    }
  });

  test("every chord has its Ctrl twin, none repeats, and only Cmd/Ctrl+U shares a chord with a host binding", () => {
    const sig = new Set(
      TEXT_FORMAT_KEYBINDINGS.map((k) => `${k.key}→${k.command}`),
    );
    expect(sig.size).toBe(TEXT_FORMAT_KEYBINDINGS.length);
    for (const k of TEXT_FORMAT_KEYBINDINGS) {
      const twin = k.key.includes("cmd")
        ? k.key.replace("cmd", "ctrl")
        : k.key.replace("ctrl", "cmd");
      expect(sig.has(`${twin}→${k.command}`), k.key).toBe(true);
      expect(k.when, k.key).toBeDefined();
    }
    const host = new Set(TABLES.map((k) => k.key));
    expect(
      TEXT_FORMAT_KEYBINDINGS.filter((k) => host.has(k.key)).map((k) => k.key),
    ).toEqual(["cmd+u", "ctrl+u"]);
    // paged.slide's chords stay free.
    const slide = new Set<string>(SLIDE_KEYBINDINGS.map(([key]) => key));
    expect(
      TEXT_FORMAT_KEYBINDINGS.filter((k) => slide.has(k.key)).map((k) => k.key),
    ).toEqual([]);
  });
});
