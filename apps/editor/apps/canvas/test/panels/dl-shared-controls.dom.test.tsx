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

// The shared controls of the Direct Layout brief (chapter 11) whose
// behaviour was in place, each proven in a real panel over the real engine
// (the panel harness): the acceptance test of the study is the test, and
// its title claims the study (editor ADR 1249).

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { computeAccessibleDescription } from "dom-accessibility-api";

import { IDENTITY_CAMERA } from "@paged-media/client";
import { setHostColorPicker } from "@paged-media/panel-kit";
import {
  createEditorScope,
  frameEdgesContribution,
  getViewToggle,
  OverlayHost,
  setViewToggle,
  subscribeViewToggles,
  TogglePill,
  useDocument,
  useEditorScope,
  viewPreferences,
} from "@paged-media/shell";
import { hexToRgb } from "@paged-media/ui";

import { CharacterPanel } from "../../src/panels/type/character-panel";
import { ExportCenterPanel } from "../../src/panels/output/export-center-panel";
import {
  openViewPreferences,
  ViewPreferencesDialog,
} from "../../src/panels/view/view-preferences-dialog";
import { SwatchesPanel } from "../../src/panels/color/swatches-panel";
import { HostColorPicker } from "../../src/plugins/plugin-color-picker";
import { richScene, shapesScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action } from "./support/cockpit";
import { settleTimers } from "./support/styles";

afterEach(() => {
  unmountAll();
  setHostColorPicker(null);
});

const undoLen = async (h: PanelHarness<unknown>) =>
  (await h.client.undoLog(0)).undoLen;

/** The document's state as its save and its history see it. */
async function publication(h: PanelHarness<unknown>) {
  return {
    undo: await undoLen(h),
    edits: h.client.editMark,
    dirty: (await h.client.documentMeta()).dirty,
  };
}

describe("Switches (DL-11.08)", () => {
  /** A display switch beside the canvas's overlay layer, as the editor
   *  lays them out: the switch is the shared one (TogglePill), the canvas
   *  the editor's overlay host with the Frame edges aid registered. */
  function FrameEdgesSwitch() {
    const scope = useEditorScope();
    const { handle } = useDocument();
    const on = useSyncExternalStore(
      (l) => subscribeViewToggles(scope, l),
      () => getViewToggle(scope, "frameEdges"),
    );
    const pages = handle?.pageIds ?? [];
    return (
      <>
        <TogglePill
          label="Show frame edges"
          checked={on}
          onToggle={(next) => setViewToggle(scope, "frameEdges", next)}
        />
        <OverlayHost
          camera={IDENTITY_CAMERA}
          pageIds={pages}
          pageRects={pages.map((_, i) => ({
            x: 0,
            y: i * 800,
            w: 612,
            h: 792,
          }))}
          width={612}
          height={792}
        />
      </>
    );
  }

  test("DL-11.08 — a switch toggled from the keyboard changes the canvas at once, keeps the focus and leaves the publication's history and output alone", async () => {
    const h = await mountPanel(FrameEdgesSwitch, {
      scene: shapesScene,
      registries: (r) => {
        r.overlays.register(frameEdgesContribution);
      },
    });
    const sw = h.view.getByRole("switch", { name: "Show frame edges" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(h.root.querySelector("[data-frame-edges]")).toBeNull();
    const before = await publication(h);
    const bytes = await h.client.exportPaged();
    const from = h.mark();

    act(() => sw.focus());
    await h.user.keyboard(" ");
    await h.settle();

    // The state and its name are announced; the canvas draws the edges of
    // the page items at once.
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(getViewToggle(h.scope, "frameEdges")).toBe(true);
    const edges = h.root.querySelector("[data-frame-edges]");
    expect(edges).not.toBeNull();
    expect(Number(edges!.getAttribute("data-frame-edges"))).toBeGreaterThan(0);
    // The switch stays where it is, focused, so the same key reverses it.
    expect(document.activeElement).toBe(sw);
    // A display option is not an edit: nothing reached the document.
    expect(h.mutations(from)).toEqual([]);
    expect(await publication(h)).toEqual(before);
    expect(await h.client.exportPaged()).toEqual(bytes);

    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(h.root.querySelector("[data-frame-edges]")).toBeNull();
    expect(document.activeElement).toBe(sw);
    expect(await publication(h)).toEqual(before);
  });

  test("a switch over targets that differ is announced as Mixed, and one press sets them all", async () => {
    const h = await mountPanel(CharacterPanel, {
      id: "paged.character",
      scene: richScene,
    });
    const s = h.scene as RichScene;
    const range = (a: number, b: number) =>
      `storyRange:${s.storyId}@${a}..${b}`;
    // "Hello" underlined, " world" not.
    await h.mutate({
      op: "set",
      args: {
        address: range(0, 5),
        path: "characterUnderline",
        value: { type: "bool", value: true },
      },
    } as never);
    await h.selectText(s.storyId, 0, 11);
    const sw = h
      .field("characterUnderline")
      .querySelector<HTMLElement>('[role="switch"]')!;
    expect(computeAccessibleDescription(sw)).toBe("Mixed");
    const before = await undoLen(h);
    await h.click(sw);
    expect(await h.get(range(0, 11), "characterUnderline")).toEqual({
      type: "bool",
      value: true,
    });
    expect(await undoLen(h)).toBe(before + 1);
    expect(computeAccessibleDescription(sw)).toBe("");
  });
});

describe("Drag to adjust (DL-11.17)", () => {
  test("DL-11.17 — a drag of the label previews on the page; Escape after leaving the panel puts page and field back with no undo entry, a released drag is one entry", async () => {
    const h = await mountPanel(CharacterPanel, {
      id: "paged.character",
      scene: richScene,
    });
    const s = h.scene as RichScene;
    const range = `storyRange:${s.storyId}@0..5`;
    const leading = (value: number | null) => ({ type: "length", value });
    await h.mutate({
      op: "set",
      args: { address: range, path: "characterLeading", value: leading(112) },
    } as never);
    await h.selectText(s.storyId, 0, 5);
    const field = h.field("characterLeading");
    const input = field.querySelector("input")!;
    const label = field.querySelector<HTMLElement>("[data-scrub-handle]")!;
    expect(input.value).toBe("112 pt");
    // The label is the scrub handle, with the horizontal scrub cursor; the
    // value stays an ordinary text field.
    expect(label.style.cursor).toBe("ew-resize");
    expect(input.type).toBe("text");
    const start = await undoLen(h);

    // Drag from 112 pt to 106 pt: the page previews it.
    await act(async () => {
      fireEvent.pointerDown(label, { button: 0, pointerId: 1, clientX: 300 });
    });
    for (const x of [298, 296, 294])
      await act(async () => {
        fireEvent.pointerMove(label, { pointerId: 1, clientX: x });
      });
    await h.settle();
    expect(input.value).toBe("106 pt");
    expect(await h.get(range, "characterLeading")).toEqual(leading(106));
    // The pointer leaves the panel (the capture keeps the drag) ...
    await act(async () => {
      fireEvent.pointerLeave(h.root, { pointerId: 1, clientX: -40 });
      fireEvent.pointerMove(label, { pointerId: 1, clientX: 294 });
    });
    // ... and Escape cancels it.
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    await h.settle();
    expect(input.value).toBe("112 pt");
    expect(await h.get(range, "characterLeading")).toEqual(leading(112));
    expect(await undoLen(h)).toBe(start);
    // The cursor the drag held is handed back.
    expect(label.style.cursor).toBe("ew-resize");
    expect(field.hasAttribute("data-scrubbing")).toBe(false);

    // A completed drag is one undo entry, however many values it showed.
    await act(async () => {
      fireEvent.pointerDown(label, { button: 0, pointerId: 2, clientX: 300 });
    });
    for (const x of [299, 297, 296, 294])
      await act(async () => {
        fireEvent.pointerMove(label, { pointerId: 2, clientX: x });
      });
    await act(async () => {
      fireEvent.pointerUp(label, { pointerId: 2, clientX: 294 });
    });
    await h.settle();
    expect(input.value).toBe("106 pt");
    expect(await h.get(range, "characterLeading")).toEqual(leading(106));
    expect(await undoLen(h)).toBe(start + 1);
    // One undo returns to where the drag began.
    await act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await h.get(range, "characterLeading")).toEqual(leading(112));
  });
});

describe("Color value (DL-11.25)", () => {
  /** The View preferences dialog: its grid colour is an editor colour (a
   *  marker of the editor, not an ink of the publication). */
  const open = () => {
    const scope = createEditorScope();
    openViewPreferences(scope);
    return scope;
  };
  const gridColor = () =>
    document.querySelector<HTMLElement>('[data-view-pref="gridColor"]')!;

  test("DL-11.25 — a colour entered in the host's picker is one RGB value for chip and picker, read back unchanged where no picker is wired, and the publication's swatches stay as they were", async () => {
    setHostColorPicker(HostColorPicker);
    const h = await mountPanel(ViewPreferencesDialog, {
      scene: richScene,
      scope: open(),
    });
    const swatches = await h.client.collection("swatches");
    const start = await publication(h);
    const from = h.mark();

    // The compact chip is named and opens the host's picker.
    const chip = gridColor().querySelector<HTMLElement>(
      "[data-color-input-chip]",
    )!;
    expect(chip.getAttribute("aria-label")).toBe("Color");
    await h.click(chip);
    // The picker's hex field is keyed by the engine's answer for the colour
    // (a remount when it lands): wait for it before typing.
    const hexField = () =>
      gridColor().querySelector<HTMLInputElement>("[data-mixer-hex]");
    for (let i = 0; i < 50 && hexField()?.value.toLowerCase() !== "8fb8ff"; i++)
      await settleTimers(h, 20);
    const hex = hexField()!;
    expect(hex.value.toLowerCase()).toBe("8fb8ff");
    // Typed from the keyboard (the row is a <label>: a pointer press inside
    // it is not part of this study).
    act(() => hex.focus());
    hex.select();
    await h.user.keyboard("2952DF{Enter}");
    await h.settle();

    // One RGB value: the editor's colour, the chip and the picker's
    // channels agree.
    expect(viewPreferences(h.scope).gridColor).toBe("#2952df");
    expect(hexToRgb(viewPreferences(h.scope).gridColor)).toEqual([41, 82, 223]);
    expect(chip.getAttribute("title")).toBe("#2952df");
    const channel = (name: string) =>
      gridColor().querySelector<HTMLInputElement>(
        `input[aria-label="${name}"]`,
      )!.value;
    expect([channel("Red"), channel("Green"), channel("Blue")]).toEqual([
      "41",
      "82",
      "223",
    ]);

    // The publication: its swatch list, its history and its edits are
    // untouched.
    expect(h.mutations(from)).toEqual([]);
    expect(await h.client.collection("swatches")).toEqual(swatches);
    expect(await publication(h)).toEqual(start);

    // Reopened in a host that wires no picker: the browser's own colour
    // input, named, with the same value.
    h.unmount();
    setHostColorPicker(null);
    openViewPreferences(h.scope);
    const again = await mountPanel(ViewPreferencesDialog, {
      scene: richScene,
      scope: h.scope,
    });
    const native = gridColor() as HTMLInputElement;
    expect(native.type).toBe("color");
    expect(native.getAttribute("aria-label")).toBe("Color");
    expect(native.value.toLowerCase()).toBe("#2952df");
    expect(hexToRgb(viewPreferences(again.scope).gridColor)).toEqual([
      41, 82, 223,
    ]);
  });
});

describe("Color channels (DL-11.27)", () => {
  const editButton = (h: PanelHarness<unknown>, id: string) =>
    h.root
      .querySelector(`[data-swatch-id="${CSS.escape(id)}"]`)!
      .querySelector<HTMLElement>('[data-action="edit-swatch"]')!;
  const editor = () =>
    document.querySelector<HTMLElement>("[data-swatch-editor]");
  const channelInputs = () => [
    ...editor()!.querySelectorAll<HTMLInputElement>(
      "[data-mixer-channel] input",
    ),
  ];
  const channels = () => channelInputs().map((i) => i.value);
  const tint = () =>
    editor()!.querySelector<HTMLInputElement>("[data-mixer-tint] input")!;
  const preview = () =>
    editor()!.querySelector("[data-mixer-preview]")!.getAttribute("title");
  /** Close the swatch's Definition, back to the list. */
  const closeEditor = async (h: PanelHarness<unknown>) => {
    await h.click(h.root.querySelector('[data-action="swatch-back"]')!);
    expect(editor()).toBeNull();
  };

  test("DL-11.27 — of two magenta edits whose first preview is late, only the newest preview shows; reopened after saving, the editor reads the four authored percentages and the tint", async () => {
    const h = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      scene: richScene,
    });
    const red = (h.scene as RichScene).red;
    await settleTimers(h);
    await h.click(h.root.querySelector('[data-swatch-layout="list"]')!);
    await h.click(editButton(h, red));
    await settleTimers(h);
    expect(channels()).toEqual(["0", "100", "100", "0"]);

    // Hold the first preview the engine is asked for; let later ones
    // through.
    const real = h.client.colorCompute.bind(h.client);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let calls = 0;
    h.client.colorCompute = async (args) => {
      calls += 1;
      if (calls === 1) await held;
      return real(args);
    };
    const newest = (
      await real({ space: "CMYK", value: [0, 78, 100, 0], tint: null })
    ).rgbHex;
    const stale = (
      await real({ space: "CMYK", value: [0, 60, 100, 0], tint: null })
    ).rgbHex;
    expect(stale).not.toBe(newest);

    // Magenta twice: 60 (its preview held), then 78.
    await h.typeInto(channelInputs()[1]!, "60");
    await settleTimers(h);
    await h.typeInto(channelInputs()[1]!, "78");
    await settleTimers(h);
    expect(preview()).toBe(newest);
    // The late answer for 60 arrives after the newer one: dropped.
    await h.act(async () => {
      release();
      await held;
    });
    await settleTimers(h);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(preview()).toBe(newest);

    // A tint, then reopened in the same session: the authored channels.
    await h.typeInto(tint(), "80");
    await settleTimers(h);
    expect(await h.get(`swatch:${red}`, "color")).toMatchObject({
      value: { space: "CMYK", value: [0, 78, 100, 0], tint: 80 },
    });
    await closeEditor(h);
    await h.click(editButton(h, red));
    await settleTimers(h);
    expect(channels()).toEqual(["0", "78", "100", "0"]);
    expect(tint().value).toBe("80");

    // Saved, and opened again from the saved file.
    const saved = await h.client.exportPaged();
    h.unmount();
    const again = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      document: saved,
    });
    await settleTimers(again);
    await again.click(again.root.querySelector('[data-swatch-layout="list"]')!);
    await again.click(editButton(again, red));
    await settleTimers(again);
    expect(channels()).toEqual(["0", "78", "100", "0"]);
    expect(tint().value).toBe("80");
  });
});

describe("Choice rows (DL-11.11)", () => {
  const row = (h: PanelHarness<unknown>, id: string) =>
    h.root.querySelector<HTMLElement>(`[data-export-target="${id}"]`)!;
  const chosen = (h: PanelHarness<unknown>) =>
    [...h.root.querySelectorAll<HTMLElement>('[role="radio"]')]
      .filter((r) => r.getAttribute("aria-checked") === "true")
      .map((r) => r.getAttribute("data-export-target"));

  test("DL-11.11 — Down moves focus without choosing, Space chooses, and a row's own action never changes the choice", async () => {
    const h = await mountPanel(ExportCenterPanel, {
      id: "paged.export-center",
    });
    // The group is named for assistive technology.
    const group = h.root.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBeTruthy();
    // Print PDF is the chosen output.
    expect(chosen(h)).toEqual(["pdf-x4"]);
    const print = row(h, "pdf-x4");
    const digital = row(h, "image");

    // Down moves the focus to the next output and keeps Print chosen.
    act(() => print.focus());
    await h.user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(digital);
    expect(chosen(h)).toEqual(["pdf-x4"]);

    // Space chooses the focused output.
    await h.user.keyboard(" ");
    await h.settle();
    expect(chosen(h)).toEqual(["image"]);
    expect(document.activeElement).toBe(digital);

    // Opening Print's own action (its Export… settings) keeps the choice:
    // a nested action is not a choice of its row.
    const before = await undoLen(h);
    await h.click(action(h.root, "export-center-pdf-x4"));
    expect(chosen(h)).toEqual(["image"]);
    // Nothing was written to the publication.
    expect(await undoLen(h)).toBe(before);

    // The choice changes only when the user changes it.
    await h.click(print);
    expect(chosen(h)).toEqual(["pdf-x4"]);
  });
});
