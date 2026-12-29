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

// The resting and pressed states of the Direct Layout brief's ch32 matrix
// on the one numeric field, over the real engine: a field ready to edit
// (Ready: the same property read alike by the control bar and the
// Character panel, activated by its label, the keyboard or the pointer),
// and a scrub of its label under way (Pressed or dragging: the pointer
// held, the change named beside the handle without moving the row, the
// original value kept until the release commits once).

import { act, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { CharacterPanel } from "../../src/panels/type/character-panel";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { len, set } from "../panels/support/frames";
import { WorkspaceBar } from "../panels/support/workspace-bar";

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

/** The control bar over the Character panel, as the editor shows them. */
function BarAndCharacter() {
  return (
    <>
      <div data-test-view="bar">
        <WorkspaceBar />
      </div>
      <div data-test-view="panel">
        <CharacterPanel />
      </div>
    </>
  );
}

const barField = (h: H, id: string) =>
  h.root.querySelector<HTMLElement>(
    `[data-test-view="bar"] [data-bar-field="paged.layout.${id}"]`,
  )!;
const barInput = (h: H, id: string) =>
  barField(h, id).querySelector<HTMLInputElement>("input")!;
const panelField = (h: H) =>
  h.root.querySelector<HTMLElement>(
    '[data-test-view="panel"] [data-property-field="characterLeading"] [data-numeric-field]',
  )!;
const panelInput = (h: H) =>
  panelField(h).querySelector<HTMLInputElement>("input")!;

/** Both views of leading, as each shows it and says it. */
const readings = (h: H) => ({
  bar: [
    barInput(h, "leading").value,
    barField(h, "leading").querySelector("[data-numeric-unit]")?.textContent,
    barInput(h, "leading").getAttribute("aria-valuetext"),
  ],
  panel: [panelInput(h).value, panelInput(h).getAttribute("aria-valuetext")],
});

const selected = (el: HTMLInputElement) =>
  el.selectionStart === 0 && el.selectionEnd === el.value.length;

describe("Ready (ch32)", () => {
  test("DL-S-ready — the bar and the Character panel read the same leading; it is activated by its label, by Tab and by a click, each edit read back by both views, and three undos return to the start", async () => {
    covers("panel:paged.character");
    const h = await mountPanel(BarAndCharacter, {
      id: "paged.character",
      scene,
    });
    await h.selectText(h.scene.storyId, 0, 5);
    const start = await undoLen(h);
    // Named and resolved alike in both views.
    expect(readings(h)).toEqual({
      bar: ["106", "pt", "106 pt"],
      panel: ["106 pt", "106 pt"],
    });
    expect(barInput(h, "leading").getAttribute("role")).toBe("spinbutton");
    expect(barInput(h, "leading").getAttribute("aria-label")).toMatch(
      /^Leading/,
    );
    // The panel's field is named by the label that stands above it.
    const name = panelInput(h).getAttribute("aria-labelledby")!;
    expect(document.getElementById(name)?.textContent).toMatch(/leading/i);

    // By its label: a click on the label above the panel's field puts the
    // focus in the field with the value selected, and changes nothing.
    await h.user.click(
      h.root.querySelector<HTMLElement>(
        '[data-test-view="panel"] [data-property-field="characterLeading"] .pg-field-name',
      )!,
    );
    await h.settle();
    expect(document.activeElement).toBe(panelInput(h));
    expect(selected(panelInput(h))).toBe(true);
    expect(await undoLen(h)).toBe(start);
    await h.user.keyboard("108{Enter}");
    await h.settle();
    expect(readings(h)).toEqual({
      bar: ["108", "pt", "108 pt"],
      panel: ["108 pt", "108 pt"],
    });

    // The bar's label does the same.
    await h.user.click(
      barField(h, "leading").querySelector<HTMLElement>(".pg-bar-label-name")!,
    );
    await h.settle();
    expect(document.activeElement).toBe(barInput(h, "leading"));
    expect(selected(barInput(h, "leading"))).toBe(true);
    await h.user.keyboard("{Escape}");
    await h.settle();

    // By the keyboard: Tab from the size field reaches leading past its
    // Local badge (in its name, before the value), Shift+Tab goes back.
    act(() => barInput(h, "fontSize").focus());
    await h.user.tab();
    expect(document.activeElement?.getAttribute("data-local-reset")).toBe(
      "paged.layout.leading",
    );
    await h.user.tab();
    expect(document.activeElement).toBe(barInput(h, "leading"));
    await h.user.tab({ shift: true });
    await h.user.tab({ shift: true });
    expect(document.activeElement).toBe(barInput(h, "fontSize"));
    await h.user.tab();
    await h.user.tab();
    await h.user.keyboard("110{Enter}");
    await h.settle();
    expect(readings(h)).toEqual({
      bar: ["110", "pt", "110 pt"],
      panel: ["110 pt", "110 pt"],
    });

    // By the pointer: a click in the value selects it for typing.
    await h.user.click(panelInput(h));
    expect(document.activeElement).toBe(panelInput(h));
    expect(selected(panelInput(h))).toBe(true);
    await h.user.keyboard("112{Enter}");
    await h.settle();
    expect(await h.get(hello(h), "characterLeading")).toEqual(len(112));
    expect(readings(h).bar).toEqual(["112", "pt", "112 pt"]);
    expect(await undoLen(h)).toBe(start + 3);

    // Back where it started.
    for (let i = 0; i < 3; i++)
      await act(async () => {
        await h.client.undo();
      });
    await h.settle();
    expect(readings(h)).toEqual({
      bar: ["106", "pt", "106 pt"],
      panel: ["106 pt", "106 pt"],
    });
  });
});

describe("Pressed or dragging (ch32)", () => {
  test("DL-S-pressed-or-dragging — a scrub of the label in the Character panel and the bar holds the pointer, presses the handle and names the change beside it out of the row's layout; Escape and a lost capture put 106 pt back with no undo entry; a release commits once and one undo returns", async () => {
    covers("panel:paged.character");
    const h = await mountPanel(BarAndCharacter, {
      id: "paged.character",
      scene,
    });
    await h.selectText(h.scene.storyId, 0, 5);
    const start = await undoLen(h);

    // 6 px to the left, one point each.
    const views = [
      {
        root: () => panelField(h),
        to: 100,
        readout: "106 pt → 100 pt (−6 pt)",
        saved: "106 pt",
        // The panel previews the drag on the page.
        held: 100,
      },
      {
        root: () => barField(h, "leading"),
        to: 100,
        readout: "106 pt → 100 pt (−6 pt)",
        saved: "106",
        // The bar's field writes on release only.
        held: 106,
      },
    ];
    for (const view of views) {
      const root = view.root;
      const handle = root().querySelector<HTMLElement>("[data-scrub-handle]")!;
      const input = root().querySelector<HTMLInputElement>("input")!;
      const captured: number[] = [];
      const released: number[] = [];
      handle.setPointerCapture = (id: number) => void captured.push(id);
      handle.releasePointerCapture = (id: number) => void released.push(id);
      // The parts that take room in the row (not an absolutely placed
      // layer, not a screen reader's live text).
      const inRow = () =>
        [...root().children].filter(
          (el) =>
            (el as HTMLElement).style.position !== "absolute" &&
            !el.classList.contains("sr-only"),
        );
      const sameRow = (before: Element[]) => {
        const now = inRow();
        return (
          now.length === before.length && now.every((el, i) => el === before[i])
        );
      };
      const rowBefore = inRow();

      // Press and drag: the pointer is held, the handle pressed, the
      // change named beside it.
      await act(async () => {
        fireEvent.pointerDown(handle, {
          button: 0,
          pointerId: 7,
          clientX: 300,
        });
      });
      expect(captured).toEqual([7]);
      expect(handle.hasAttribute("data-pressed")).toBe(true);
      for (const x of [298, 296, 294])
        await act(async () => {
          fireEvent.pointerMove(handle, { pointerId: 7, clientX: x });
        });
      await h.settle();
      const readout = root().querySelector<HTMLElement>(
        "[data-scrub-readout]",
      )!;
      expect(readout.textContent).toBe(view.readout);
      expect(readout.getAttribute("aria-hidden")).toBe("true");
      // Out of the row's layout: the row's own parts are where they were.
      expect(readout.style.position).toBe("absolute");
      expect(readout.style.pointerEvents).toBe("none");
      expect(sameRow(rowBefore)).toBe(true);
      // While the pointer is held the original is kept, beside the value
      // for Escape; the page shows the preview where the view gives one.
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(view.held));

      // Escape: the original comes back, no undo entry.
      await act(async () => {
        fireEvent.keyDown(document.body, { key: "Escape" });
      });
      await h.settle();
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
      expect(input.value).toBe(view.saved);
      expect(handle.hasAttribute("data-pressed")).toBe(false);
      expect(root().querySelector("[data-scrub-readout]")).toBe(null);
      expect(released).toEqual([7]);
      expect(await undoLen(h)).toBe(start);

      // A capture lost mid-drag (another element took the pointer) ends
      // it the same way.
      await act(async () => {
        fireEvent.pointerDown(handle, {
          button: 0,
          pointerId: 8,
          clientX: 300,
        });
      });
      await act(async () => {
        fireEvent.pointerMove(handle, { pointerId: 8, clientX: 290 });
      });
      expect(handle.hasAttribute("data-pressed")).toBe(true);
      await act(async () => {
        fireEvent(
          handle,
          new PointerEvent("lostpointercapture", {
            bubbles: true,
            pointerId: 8,
          }),
        );
      });
      await h.settle();
      expect(handle.hasAttribute("data-pressed")).toBe(false);
      expect(input.value).toBe(view.saved);
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
      expect(await undoLen(h)).toBe(start);

      // A released drag commits once.
      await act(async () => {
        fireEvent.pointerDown(handle, {
          button: 0,
          pointerId: 9,
          clientX: 300,
        });
      });
      for (const x of [298, 294])
        await act(async () => {
          fireEvent.pointerMove(handle, { pointerId: 9, clientX: x });
        });
      await act(async () => {
        fireEvent.pointerUp(handle, { pointerId: 9, clientX: 294 });
      });
      await h.settle();
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(view.to));
      expect(await undoLen(h)).toBe(start + 1);
      expect(root().querySelector("[data-scrub-readout]")).toBe(null);
      // The drag's click is the drag's end: the field does not take the
      // focus for it.
      await act(async () => {
        fireEvent.click(handle);
      });
      expect(document.activeElement).not.toBe(input);

      // Return: one undo.
      await act(async () => {
        await h.client.undo();
      });
      await h.settle();
      expect(await h.get(hello(h), "characterLeading")).toEqual(len(106));
      expect(await undoLen(h)).toBe(start);
    }
  });
});
