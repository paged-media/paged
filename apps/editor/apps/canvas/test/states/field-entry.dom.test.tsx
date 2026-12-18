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

// The entry states of the Direct Layout brief's ch32 matrix over the real
// engine: a value the field cannot take (Invalid) and text an input method
// is still composing (Composition). The surfaces are the ones a user types
// in: the bar's and the inspector's numeric field, the typed text field of
// a property no catalogue leaf draws (a frame's transform), a multi-line
// draft field, the command palette, and the editor's own keys (a document
// command's shortcut and a listener on the editor's keyboard).

import { act, fireEvent } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import { DraftTextarea } from "@paged-media/panel-kit";
import {
  CommandPalette,
  notifyPalette,
  PropertyField,
  useEditorKeys,
} from "@paged-media/shell";

import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { addr, len, set } from "../panels/support/frames";

afterEach(unmountAll);

/** "Hello world / Second paragraph", "Hello" at 106 pt leading. */
const scene: SceneBuilder<TextScene> = async (ctx) => {
  const s = await textScene(ctx);
  await apply(
    ctx.client,
    set(
      `storyRange:${s.storyId}@0..5`,
      "characterLeading",
      len(106),
    ) as Mutation,
  );
  return s;
};

type H = PanelHarness<TextScene>;

const hello = (h: H) => `storyRange:${h.scene.storyId}@0..5`;
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;
const numeric = (h: H, which: "bar" | "inspector") =>
  h.root.querySelector<HTMLElement>(
    `[data-test-view="${which}"] [data-numeric-field]`,
  )!;
const numericInput = (h: H, which: "bar" | "inspector") =>
  numeric(h, which).querySelector<HTMLInputElement>("input")!;
/** The ids an element is described by, as the elements' words. */
const describedBy = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id));
const caret = (el: HTMLInputElement) => [el.selectionStart, el.selectionEnd];

async function typeInto(h: H, el: HTMLInputElement, value: string) {
  await h.user.click(el);
  await h.user.clear(el);
  await h.user.type(el, value);
  await h.settle();
}

/** Leading in the bar and in the inspector, over the text selection. */
function Leading() {
  return (
    <div>
      <div data-test-view="bar">
        <PropertyField
          path="characterLeading"
          scope="content"
          label="Leading"
          chrome={{ step: 0.5, variant: "bar" }}
        />
      </div>
      <div data-test-view="inspector">
        <PropertyField
          path="characterLeading"
          scope="content"
          label="Leading"
          chrome={{ step: 0.5 }}
        />
      </div>
    </div>
  );
}

/** The selected frame's transform: the typed text field. */
function Transform() {
  return <PropertyField path="frameTransform" label="Transform" />;
}

describe("Invalid (ch32)", () => {
  test("DL-S-invalid — in the inspector, the bar and a typed field a refused entry keeps the typed text, says why next to the field through aria-describedby, writes nothing, and a correction keeps the caret where the user put it", async () => {
    const h = await mountPanel(Leading, { id: "test.invalid", scene });
    await h.selectText(h.scene.storyId, 0, 5);
    const start = await undoLen(h);

    // The inspector: 108 ÷ 0 is refused, the text stays, the reason is
    // next to the field and is the input's description.
    const field = numericInput(h, "inspector");
    await typeInto(h, field, "108/0");
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(field.value).toBe("108/0");
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const reason = describedBy(field).find((el) =>
      el?.hasAttribute("data-numeric-error"),
    );
    expect(reason?.textContent).toBe("Cannot divide by zero.");
    expect(numeric(h, "inspector").contains(reason!)).toBe(true);
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
    expect(await undoLen(h)).toBe(start);

    // The correction: the user selects "/0" and deletes it. The caret
    // stays where the deletion left it, the reason goes, nothing is
    // written until Enter.
    act(() => field.setSelectionRange(3, 5));
    await h.user.keyboard("{Backspace}");
    await h.settle();
    expect(field.value).toBe("108");
    expect(caret(field)).toEqual([3, 3]);
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    expect(
      describedBy(field).some((el) => el?.hasAttribute("data-numeric-error")),
    ).toBe(false);
    // Typing on continues at the caret: a selection made inside the text
    // is replaced, and kept until then.
    act(() => field.setSelectionRange(1, 3));
    await h.settle();
    expect(caret(field)).toEqual([1, 3]);
    await h.user.keyboard("10");
    await h.settle();
    expect(field.value).toBe("110");
    expect(caret(field)).toEqual([3, 3]);
    expect(await undoLen(h)).toBe(start);
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(110));
    expect(await undoLen(h)).toBe(start + 1);

    // The bar: a word that is no value is refused the same way.
    const bar = numericInput(h, "bar");
    await typeInto(h, bar, "tall");
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(bar.value).toBe("tall");
    expect(bar.getAttribute("aria-invalid")).toBe("true");
    expect(
      describedBy(bar).find((el) => el?.hasAttribute("data-numeric-error"))
        ?.textContent,
    ).toBe("Type a number or an expression, like 10 mm + 2 pt");
    expect(await undoLen(h)).toBe(start + 1);
    // Restore puts the saved value back; nothing was written.
    await h.click(numeric(h, "bar").querySelector("[data-numeric-restore]")!);
    expect(bar.value).toBe("110");
    expect(bar.hasAttribute("aria-invalid")).toBe(false);
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(110));
  });

  test("DL-S-invalid — the typed text field: five numbers for a transform are refused next to the field and described, the text stays, nothing is written; the corrected entry is written once", async () => {
    const h = await mountPanel(Transform, { id: "test.invalid-typed", scene });
    await h.select([h.scene.textFrame as ElementId]);
    const input = () =>
      h.field("frameTransform").querySelector<HTMLInputElement>("input")!;
    // An untransformed frame: no transform of its own.
    expect(input().value).toBe("");
    const start = await undoLen(h);

    await typeInto(h, input(), "1 0 0 1 20");
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(input().value).toBe("1 0 0 1 20");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    const reason = describedBy(input())[0];
    expect(reason?.getAttribute("role")).toBe("alert");
    expect(reason?.hasAttribute("data-typed-field-error")).toBe(true);
    expect(reason?.textContent?.length).toBeGreaterThan(0);
    expect(h.field("frameTransform").contains(reason!)).toBe(true);
    // No title-only explanation: the reason is on screen.
    expect(input().getAttribute("title")).toBe(null);
    expect(await undoLen(h)).toBe(start);

    // The correction keeps the caret: " 30" added at the end.
    await h.user.keyboard(" 30");
    await h.settle();
    expect(input().value).toBe("1 0 0 1 20 30");
    expect(caret(input())).toEqual([13, 13]);
    expect(input().hasAttribute("aria-invalid")).toBe(false);
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await undoLen(h)).toBe(start + 1);
    const written = (await h.get(
      addr(h.scene.textFrame),
      "frameTransform",
    )) as {
      value: number[];
    };
    expect(written.value.slice(4)).toEqual([20, 30]);
  });
});

describe("Composition (ch32)", () => {
  /** A key of an input method's composition, as browsers report it. */
  const composingKey = (el: Element, init: KeyboardEventInit) => {
    act(() => {
      fireEvent.keyDown(el, { ...init, isComposing: true });
    });
    act(() => {
      fireEvent.keyDown(el, { ...init, keyCode: 229 });
    });
  };

  test("DL-S-composition — Enter and Escape while an input method composes are its own in the bar, the inspector, a typed field and a multi-line field: nothing is applied or restored until the composition ends, then Enter applies once", async () => {
    let saved: string[] = [];
    function Fields() {
      return (
        <div>
          <Leading />
          <div data-test-view="notes">
            <DraftTextarea
              value="First"
              aria-label="Notes"
              onCommit={(text) => {
                saved = [...saved, text];
                return true;
              }}
            />
          </div>
        </div>
      );
    }
    const h = await mountPanel(Fields, { id: "test.composition", scene });
    await h.selectText(h.scene.storyId, 0, 5);
    const start = await undoLen(h);

    for (const which of ["inspector", "bar"] as const) {
      const field = numericInput(h, which);
      await typeInto(h, field, "112");
      act(() => {
        fireEvent.compositionStart(field);
      });
      composingKey(field, { key: "Enter" });
      composingKey(field, { key: "Escape" });
      composingKey(field, { key: "ArrowUp" });
      await h.settle();
      // The composition owns the keys: nothing applied, restored or
      // stepped; the field still holds the draft and the focus.
      expect(field.value).toBe("112");
      expect(document.activeElement).toBe(field);
      expect(numeric(h, which).hasAttribute("data-field-draft")).toBe(true);
      expect(await undoLen(h)).toBe(start);
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
      act(() => {
        fireEvent.compositionEnd(field);
      });
      // The composition has ended: Enter applies, once.
      await h.user.keyboard("{Enter}");
      await h.settle();
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(112));
      expect(await undoLen(h)).toBe(start + 1);
      // Back to 106 pt for the next round.
      await act(async () => {
        await h.client.undo();
      });
      await h.settle();
    }

    // A multi-line field: Cmd+Enter and Escape wait for the composition.
    const notes = h.root.querySelector<HTMLTextAreaElement>(
      '[data-test-view="notes"] textarea',
    )!;
    await h.user.click(notes);
    await h.user.keyboard(" draft");
    act(() => {
      fireEvent.compositionStart(notes);
    });
    composingKey(notes, { key: "Enter", metaKey: true });
    composingKey(notes, { key: "Escape" });
    expect(notes.value).toBe("First draft");
    expect(saved).toEqual([]);
    act(() => {
      fireEvent.compositionEnd(notes);
    });
    await h.user.keyboard("{Meta>}{Enter}{/Meta}");
    await h.settle();
    expect(saved).toEqual(["First draft"]);
  });

  test("DL-S-composition — the typed text field leaves Enter and Escape to the composition; the palette runs nothing and a document command's shortcut and the editor's key listeners wait until it ends", async () => {
    const ran: string[] = [];
    const heard: string[] = [];
    function Surfaces() {
      const keys = useEditorKeys();
      useEffect(
        () => keys.listen("keydown", (e) => void heard.push(e.key)),
        [keys],
      );
      return (
        <div>
          <Transform />
          <CommandPalette />
        </div>
      );
    }
    const h = await mountPanel(Surfaces, {
      id: "test.composition-keys",
      scene,
      registries: (r) => {
        r.commands.register({
          id: "test.hyphenate",
          title: "Hyphenate story",
          category: "Type",
          handler: () => void ran.push("test.hyphenate"),
        });
        r.keybindings.register({ key: "h", command: "test.hyphenate" });
      },
    });
    await h.select([h.scene.textFrame as ElementId]);
    const start = await undoLen(h);

    // The typed text field.
    const transform = h
      .field("frameTransform")
      .querySelector<HTMLInputElement>("input")!;
    const before = transform.value;
    await typeInto(h, transform, "1 0 0 1 40 50");
    act(() => {
      fireEvent.compositionStart(transform);
    });
    composingKey(transform, { key: "Enter" });
    composingKey(transform, { key: "Escape" });
    await h.settle();
    expect(transform.value).toBe("1 0 0 1 40 50");
    expect(await undoLen(h)).toBe(start);
    act(() => {
      fireEvent.compositionEnd(transform);
    });
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(transform.value).toBe(before);
    expect(await undoLen(h)).toBe(start);
    act(() => transform.blur());

    // A document command's shortcut, typed on the page: a composing "h"
    // is the input method's; the same key after it ends runs the command.
    heard.length = 0;
    act(() => {
      fireEvent.keyDown(document.body, { key: "h", isComposing: true });
      fireEvent.keyDown(document.body, { key: "h", keyCode: 229 });
      fireEvent.keyDown(document.body, { key: "Process" });
    });
    await h.settle();
    expect(ran).toEqual([]);
    expect(heard).toEqual([]);
    act(() => {
      fireEvent.keyDown(document.body, { key: "h" });
    });
    await h.settle();
    expect(ran).toEqual(["test.hyphenate"]);
    expect(heard).toEqual(["h"]);

    // The palette: Enter inside a composition completes it and runs
    // nothing; once it has ended, Enter runs the chosen command.
    await act(async () => {
      notifyPalette(h.scope, "open");
    });
    await h.settle();
    const query =
      document.body.querySelector<HTMLInputElement>("[cmdk-input]")!;
    act(() => {
      fireEvent.change(query, { target: { value: "Hyphenate story" } });
    });
    await h.settle();
    act(() => {
      fireEvent.compositionStart(query);
    });
    composingKey(query, { key: "Enter" });
    act(() => {
      fireEvent.compositionEnd(query);
    });
    expect(ran).toEqual(["test.hyphenate"]);
    expect(document.body.querySelector("[cmdk-input]")).not.toBe(null);
    // The palette's settle window after a composition ends.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    act(() => {
      fireEvent.keyDown(query, { key: "Enter" });
    });
    await h.settle();
    expect(ran).toEqual(["test.hyphenate", "test.hyphenate"]);
  });
});
