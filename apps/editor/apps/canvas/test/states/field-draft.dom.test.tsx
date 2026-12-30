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

// The draft states of the Direct Layout brief's ch32 matrix, on the one
// numeric field and the typed text field over the real engine: a value
// typed and not yet applied (Dirty draft), and a value that changes
// elsewhere while it is typed (Conflicting change). Leading is shown twice,
// in the control bar's variant and the inspector's, the way a user meets
// it; the object's name is the typed text field.

import { act, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useState } from "react";
import type { ElementId, Mutation } from "@paged-media/client";
import { fieldDraftsOf, PropertyField } from "@paged-media/shell";

import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { addr, len, set, text } from "../panels/support/frames";

afterEach(unmountAll);

/** "Hello world / Second paragraph": "Hello" at 106 pt leading, "Second"
 *  at 14 pt; the frame is named Headline. "Second" is story characters
 *  11..17, content offsets 12..18 (the break counts one): the ranges
 *  address characters, the selection takes content offsets. */
const scene: SceneBuilder<TextScene> = async (ctx) => {
  const s = await textScene(ctx);
  const m = (mutation: unknown) => apply(ctx.client, mutation as Mutation);
  await m(set(`storyRange:${s.storyId}@0..5`, "characterLeading", len(106)));
  await m(set(`storyRange:${s.storyId}@11..17`, "characterLeading", len(14)));
  await m(set(addr(s.textFrame), "itemName", text("Headline")));
  return s;
};

type H = PanelHarness<TextScene>;

/** Leading in the bar and in the inspector, over the text selection. */
function BarAndInspector() {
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

/** The selected frame's name. */
function FrameName() {
  return <PropertyField path="itemName" label="Name" />;
}

const hello = (h: H) => `storyRange:${h.scene.storyId}@0..5`;
const second = (h: H) => `storyRange:${h.scene.storyId}@11..17`;
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;
const view = (h: H, which: "bar" | "inspector") =>
  h.root.querySelector<HTMLElement>(
    `[data-test-view="${which}"] [data-numeric-field]`,
  )!;
const input = (h: H, which: "bar" | "inspector") =>
  view(h, which).querySelector<HTMLInputElement>("input")!;
/** What a field's input is described by, in words. */
const description = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" | ");

async function typeInto(h: H, el: HTMLInputElement, value: string) {
  await h.user.click(el);
  await h.user.clear(el);
  await h.user.type(el, value);
  await h.settle();
}

describe("Dirty draft (ch32)", () => {
  test("DL-S-dirty-draft — a typed leading shows beside its saved value in bar and inspector, stays with its own text when the selection moves, Escape cancels it and Enter applies it to that text only, one undo step", async () => {
    const h = await mountPanel(BarAndInspector, {
      id: "test.dirty-draft",
      scene,
    });
    await h.selectText(h.scene.storyId, 0, 5);
    expect(input(h, "inspector").value).toBe("106 pt");
    expect(input(h, "bar").value).toBe("106");
    const start = await undoLen(h);

    // Enter the state: 108 typed in the inspector, not applied. The saved
    // value shows beside the pending one, in the view typed in and in the
    // bar, which shows the same draft.
    await typeInto(h, input(h, "inspector"), "108");
    expect(document.activeElement).toBe(input(h, "inspector"));
    expect(view(h, "inspector").hasAttribute("data-field-draft")).toBe(true);
    const note = view(h, "inspector").querySelector("[data-numeric-saved]");
    expect(note?.textContent).toBe(
      "Saved: 106 pt. Enter applies, Escape cancels.",
    );
    expect(description(input(h, "inspector"))).toContain("Saved: 106 pt");
    expect(input(h, "bar").value).toBe("108");
    expect(view(h, "bar").hasAttribute("data-draft-elsewhere")).toBe(true);
    expect(
      view(h, "bar").querySelector("[data-numeric-saved]")?.textContent,
    ).toContain("Saved: 106 pt");
    // Nothing is written while it is a draft.
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
    expect(await undoLen(h)).toBe(start);

    // Cancel: Escape puts the saved value back in both views.
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(input(h, "inspector").value).toBe("106 pt");
    expect(input(h, "bar").value).toBe("106");
    expect(view(h, "inspector").querySelector("[data-numeric-saved]")).toBe(
      null,
    );
    expect(await undoLen(h)).toBe(start);

    // A draft again; then the selection moves to "Second" before it is
    // applied. The draft is Hello's: the fields show Second's own value,
    // with no draft, and nothing is written to either text.
    await typeInto(h, input(h, "inspector"), "108");
    const helloKey = view(h, "inspector")
      .closest("[data-draft-key]")!
      .getAttribute("data-draft-key")!;
    await h.selectText(h.scene.storyId, 12, 18);
    expect(input(h, "inspector").value).toBe("14 pt");
    expect(input(h, "bar").value).toBe("14");
    expect(view(h, "inspector").hasAttribute("data-field-draft")).toBe(false);
    expect(view(h, "inspector").hasAttribute("data-draft-elsewhere")).toBe(
      false,
    );
    const held = fieldDraftsOf(h.scope).get(helloKey);
    expect(held?.text).toBe("108");
    expect(held?.saved).toBe("106 pt");
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
    expect(await h.get(second(h), "characterLeading")).toEqual(len(14));
    expect(await undoLen(h)).toBe(start);

    // Back on Hello, its draft is there again with its saved value.
    await h.selectText(h.scene.storyId, 0, 5);
    expect(input(h, "inspector").value).toBe("108");
    expect(view(h, "inspector").hasAttribute("data-draft-elsewhere")).toBe(
      true,
    );
    expect(
      view(h, "inspector").querySelector("[data-numeric-saved]")?.textContent,
    ).toContain("Saved: 106 pt");

    // Apply: focusing takes the draft up, Enter writes it to Hello only,
    // as one undo step, and the draft is gone.
    await h.user.click(input(h, "inspector"));
    expect(input(h, "inspector").value).toBe("108");
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(108));
    expect(await h.get(second(h), "characterLeading")).toEqual(len(14));
    expect(await undoLen(h)).toBe(start + 1);
    expect(fieldDraftsOf(h.scope).get(helloKey)).toBeNull();
    expect(input(h, "inspector").value).toBe("108 pt");
    expect(input(h, "bar").value).toBe("108");
    expect(view(h, "bar").querySelector("[data-numeric-saved]")).toBe(null);

    // Return: one undo restores the saved value.
    await act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
    expect(input(h, "inspector").value).toBe("106 pt");
  });
});

describe("Conflicting change (ch32)", () => {
  test("DL-S-conflicting-change — leading changed by a script while 108 pt is typed shows the original, incoming and draft; Enter and leaving write nothing; keeping the draft is one step and undo brings the incoming value back; an undo under a draft can be taken instead", async () => {
    const h = await mountPanel(BarAndInspector, {
      id: "test.conflict",
      scene,
    });
    await h.selectText(h.scene.storyId, 0, 5);
    const start = await undoLen(h);

    // A draft of 108 pt; a script sets 110 pt meanwhile.
    await typeInto(h, input(h, "inspector"), "108");
    await h.mutate(set(hello(h), "characterLeading", len(110)) as never);
    await h.settle();
    const field = view(h, "inspector");
    expect(field.hasAttribute("data-field-conflict")).toBe(true);
    const box = field.querySelector<HTMLElement>("[data-numeric-conflict]")!;
    expect(box.querySelector('[role="alert"]')?.textContent).toBe(
      "Changed elsewhere while you were typing",
    );
    expect(
      box.querySelector("[data-numeric-conflict-original]")?.textContent,
    ).toBe("Original: 106 pt");
    expect(
      box.querySelector("[data-numeric-conflict-incoming]")?.textContent,
    ).toBe("Now: 110 pt");
    expect(
      box.querySelector("[data-numeric-conflict-draft]")?.textContent,
    ).toBe("Yours: 108");
    expect(description(input(h, "inspector"))).toContain("Now: 110 pt");
    expect(input(h, "inspector").value).toBe("108");
    const afterScript = await undoLen(h);
    expect(afterScript).toBe(start + 1);

    // Revalidated on commit: Enter does not write over the incoming value.
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(110));
    expect(await undoLen(h)).toBe(afterScript);
    expect(document.activeElement).toBe(input(h, "inspector"));
    // Leaving the field keeps both until the user chooses.
    await h.user.tab();
    await h.user.tab();
    await h.user.tab();
    await h.settle();
    expect(document.activeElement).not.toBe(input(h, "inspector"));
    expect(view(h, "inspector").hasAttribute("data-field-conflict")).toBe(true);
    expect(input(h, "inspector").value).toBe("108");
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(110));
    expect(await undoLen(h)).toBe(afterScript);

    // Keep the draft: one write of 108 pt.
    await h.click(
      view(h, "inspector").querySelector("[data-numeric-keep-draft]")!,
    );
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(108));
    expect(await undoLen(h)).toBe(afterScript + 1);
    expect(view(h, "inspector").hasAttribute("data-field-conflict")).toBe(
      false,
    );
    // The focus is back in the field, on the value it now holds.
    expect(document.activeElement).toBe(input(h, "inspector"));
    expect(input(h, "inspector").value).toBe("108");
    expect(input(h, "bar").value).toBe("108");
    // The incoming value is recoverable: one undo brings it back.
    await act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(110));

    // A draft of 120 pt, and an undo under it (back to 106 pt): take the
    // incoming value instead. Nothing is written; the draft is gone.
    await typeInto(h, input(h, "inspector"), "120");
    await act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
    const second = view(h, "inspector");
    expect(
      second.querySelector("[data-numeric-conflict-original]")?.textContent,
    ).toBe("Original: 110 pt");
    expect(
      second.querySelector("[data-numeric-conflict-incoming]")?.textContent,
    ).toBe("Now: 106 pt");
    const undoneTo = await undoLen(h);
    await h.click(second.querySelector("[data-numeric-take-incoming]")!);
    await h.settle();
    expect(input(h, "inspector").value).toBe("106");
    expect(view(h, "inspector").hasAttribute("data-field-conflict")).toBe(
      false,
    );
    expect(view(h, "inspector").hasAttribute("data-field-draft")).toBe(false);
    expect(input(h, "bar").value).toBe("106");
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
    expect(await undoLen(h)).toBe(undoneTo);
  });

  test("DL-S-conflicting-change — the typed text field: a name changed elsewhere while another is typed shows all three, Enter writes nothing, keeping the draft writes it once", async () => {
    const h = await mountPanel(FrameName, { id: "test.conflict-name", scene });
    await h.select([h.scene.textFrame as ElementId]);
    const field = h.field("itemName");
    const name = () => h.field("itemName").querySelector("input")!;
    expect(name().value).toBe("Headline");
    void field;

    await typeInto(h, name(), "Masthead");
    await h.mutate(
      set(addr(h.scene.textFrame), "itemName", text("Folio")) as never,
    );
    await h.settle();
    const box = h
      .field("itemName")
      .querySelector<HTMLElement>("[data-typed-field-conflict]")!;
    expect(box.querySelector("[data-conflict-original]")?.textContent).toBe(
      "Original: Headline",
    );
    expect(box.querySelector("[data-conflict-incoming]")?.textContent).toBe(
      "Now: Folio",
    );
    expect(box.querySelector("[data-conflict-draft]")?.textContent).toBe(
      "Yours: Masthead",
    );
    expect(description(name())).toContain("Now: Folio");
    const before = await undoLen(h);

    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await h.get(addr(h.scene.textFrame), "itemName")).toEqual(
      text("Folio"),
    );
    expect(await undoLen(h)).toBe(before);
    expect(name().value).toBe("Masthead");

    await h.click(
      h.field("itemName").querySelector("[data-conflict-keep-draft]")!,
    );
    await h.settle();
    expect(await h.get(addr(h.scene.textFrame), "itemName")).toEqual(
      text("Masthead"),
    );
    expect(await undoLen(h)).toBe(before + 1);
    expect(
      h.field("itemName").querySelector("[data-typed-field-conflict]"),
    ).toBe(null);
    expect(name().value).toBe("Masthead");
  });

  test("DL-S-conflicting-change — a name typed before the field has read its value is no conflict with it: Enter writes it", async () => {
    let show = () => {};
    function Late() {
      const [shown, setShown] = useState(false);
      useEffect(() => {
        show = () => setShown(true);
      }, []);
      return shown ? <FrameName /> : null;
    }
    const h = await mountPanel(Late, { id: "test.typed-early", scene });
    await h.select([h.scene.textFrame as ElementId]);
    act(() => show());
    const name = () => h.field("itemName").querySelector("input")!;
    expect(name().value).toBe("");
    fireEvent.change(name(), { target: { value: "Masthead" } });
    await h.settle();
    expect(name().value).toBe("Masthead");
    expect(
      h.field("itemName").querySelector("[data-typed-field-conflict]"),
    ).toBe(null);
    fireEvent.keyDown(name(), { key: "Enter" });
    await h.settle();
    expect(await h.get(addr(h.scene.textFrame), "itemName")).toEqual(
      text("Masthead"),
    );
  });
});
