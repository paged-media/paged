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

// The text contexts of the Direct Layout control bar (CB-2b) over the real
// engine: the text range (09.17), mixed text (09.18), a missing font
// (09.19), next text at a caret (09.16) and the compact text bar (09.75).
// The bar is the shell's `ControlBar` drawing the host's controls
// (`src/control-bar/contributions.tsx`, the text contexts in
// `src/control-bar/text/`); the overlays the bar registers are drawn next
// to it, over the document's pages, as the canvas's overlay host draws
// them.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type {
  Camera,
  ContentSelection,
  ElementId,
  Mutation,
} from "@paged-media/client";
import {
  createValueStore,
  useCamera,
  useContentSelection,
  useDocument,
  useOptionalThreading,
  useRegistries,
  useRegistryView,
} from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";
import { useEffect, useSyncExternalStore } from "react";

import "../../src/app/strings";
import { registerHostControls } from "../../src/control-bar/contributions";
import { BASELINE_BRACKET_OVERLAY } from "../../src/control-bar/text/leading";
import { insertAt } from "../../src/ui/text-editing/text-edits";
import { apply, newestStory, type SceneBuilder } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(() => {
  unmountAll();
  setActiveStrings(createStrings());
});

const inter = () =>
  new Uint8Array(
    readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
  );

const width = createValueStore(1680);
/** The content selection the bar's mount last rendered with, its
 *  setter, and the camera. */
let selected: ContentSelection | null = null;
let setSelected: (s: ContentSelection | null) => void = () => {};
let camera: Camera | null = null;
let threading: ReturnType<typeof useOptionalThreading> = null;

/** The bar, and the overlays it registers drawn over the pages. */
function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const w = useSyncExternalStore(width.subscribe, width.get, width.get);
  const overlays = useRegistryView(registries.overlays).list();
  const { handle } = useDocument();
  const { contentSelection, setContentSelection } = useContentSelection();
  const cam = useCamera().camera;
  const thread = useOptionalThreading();
  useEffect(() => {
    threading = thread;
    selected = contentSelection;
    setSelected = setContentSelection;
    camera = cam;
  });
  const pageRects = new Map(
    (handle?.pageIds ?? []).map((id, i) => [
      id,
      {
        x: 0,
        y: i * 816,
        w: handle!.pageSizesPt[i]![0],
        h: handle!.pageSizesPt[i]![1],
      },
    ]),
  );
  return (
    <>
      <ControlBar width={w} />
      <svg data-test-overlays="">
        {overlays.map((o) => {
          const Render = o.render;
          return (
            <Render
              key={o.id}
              paged={null as never}
              camera={{ scale: 1, tx: 0, ty: 0, rotation: 0 }}
              pageRects={pageRects as never}
            />
          );
        })}
      </svg>
    </>
  );
}

const STYLE = "ParagraphStyle/Feature title";
const EMPHASIS = "CharacterStyle/Emphasis";
/** The headline: four words, set narrow enough to take two lines. */
const HEADLINE = "Field notes on paper";
const BODY = "The body copy runs on below it.";

interface Scene {
  pageId: string;
  frame: ElementId;
  storyId: string;
  /** A second frame's story, never read before a test selects it. */
  otherStory: string;
}

/** The headline in Feature title (leading 112 pt), its own leading
 *  106 pt, tracking −10 and "notes" set italic, in Black; Emphasis is an
 *  italic character style. */
const sceneWith =
  (
    more?: (
      m: (mutation: unknown) => Promise<unknown>,
      storyId: string,
    ) => Promise<void>,
  ): SceneBuilder<Scene> =>
  async ({ client, handle }) => {
    const m = (mutation: unknown) => apply(client, mutation as Mutation);
    // The engine sets lines once a face is there (Inter stands in).
    await client.registerFont("Inter", inter());
    const pageId = handle.pageIds[0]!;
    const made = await m({
      op: "insertTextFrame",
      args: { pageId, bounds: [36, 36, 740, 130] },
    });
    const frame = made.createdId!;
    const storyId = await newestStory(client);
    await m({
      op: "insertText",
      args: { storyId, offset: 0, text: `${HEADLINE}\n${BODY}` },
    });
    await m({
      op: "createParagraphStyle",
      args: { selfId: STYLE, name: "Feature title" },
    });
    await m({
      op: "set",
      args: {
        address: `style:paragraph/${STYLE}`,
        path: "characterLeading",
        value: { type: "length", value: 112 },
      },
    });
    await m({
      op: "applyStyle",
      args: { storyId, start: 0, end: 0, style: STYLE, scope: "paragraph" },
    });
    await m({
      op: "createCharacterStyle",
      args: { selfId: EMPHASIS, name: "Emphasis" },
    });
    await m({
      op: "set",
      args: {
        address: `style:character/${EMPHASIS}`,
        path: "characterFontStyle",
        value: { type: "text", value: "Italic" },
      },
    });
    const set = (range: string, path: string, value: unknown) =>
      m({
        op: "set",
        args: { address: `storyRange:${storyId}@${range}`, path, value },
      });
    const all = `0..${HEADLINE.length + 1 + BODY.length}`;
    await set(all, "characterFontFamily", { type: "text", value: "Inter" });
    await set("0..20", "characterLeading", { type: "length", value: 106 });
    await set("0..20", "characterTracking", { type: "length", value: -10 });
    await set("6..11", "characterFontStyle", { type: "text", value: "Italic" });
    await set("0..20", "characterFillColor", {
      type: "colorRef",
      value: "Color/Black",
    });
    await m({
      op: "set",
      args: {
        address: `textFrame:${(frame as { id: string }).id}`,
        path: "itemName",
        value: { type: "text", value: "Headline" },
      },
    });
    await m({
      op: "insertTextFrame",
      args: { pageId, bounds: [36, 300, 200, 560] },
    });
    const otherStory = await newestStory(client);
    await m({
      op: "insertText",
      args: { storyId: otherStory, offset: 0, text: "Another story" },
    });
    await more?.(m, storyId);
    return { pageId, frame, storyId, otherStory };
  };

type H = PanelHarness<Scene>;

async function mount(
  builder: SceneBuilder<Scene> = sceneWith(),
  defaultFont?: Uint8Array,
): Promise<H> {
  localStorage.clear();
  width.set(1680);
  return (await mountPanel(Bar, {
    id: "paged.test.textBar",
    scene: builder,
    ...(defaultFont ? { defaultFont } : {}),
  })) as H;
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const entries = (h: H) =>
  [...bar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]")].map(
    (e) => e.getAttribute("data-bar-entry"),
  );
const control = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-bar-field="paged.layout.${id}"]`);
const select = (h: H, testId: string) =>
  bar(h).querySelector<HTMLSelectElement>(
    `select[data-control-field="${testId}"]`,
  )!;
const shown = (s: HTMLSelectElement) =>
  s.options[s.selectedIndex]?.textContent ?? null;
const range = (h: { scene: { storyId: string } }, a: number, b: number) =>
  `storyRange:${h.scene.storyId}@${a}..${b}`;

describe("the target chip while text is typed", () => {
  test("a caret that stays in its frame asks the engine for nothing", async () => {
    const h = await mount();
    await h.selectText(h.scene.storyId, 2, 2);
    await h.settle();
    const name = () =>
      bar(h).querySelector("[data-bar-target-name]")!.textContent;
    expect(name()).toBe("Headline · insertion point");

    // The name is read from the frame, the geometry by the selection once.
    const asked: string[] = [];
    const client = h.client as unknown as {
      caretGeometry: (sel: unknown) => Promise<unknown>;
      frameChain: (id: string) => Promise<unknown>;
      send: (m: unknown) => Promise<unknown>;
    };
    const { caretGeometry, frameChain, send } = client;
    client.caretGeometry = (sel) => {
      asked.push("caretGeometry");
      return caretGeometry.call(client, sel);
    };
    client.frameChain = (id) => {
      asked.push("frameChain");
      return frameChain.call(client, id);
    };
    client.send = (m) => {
      const text = JSON.stringify(m);
      if (text.includes("itemName")) asked.push("itemName");
      return send.call(client, m);
    };
    for (const at of [3, 4, 5]) {
      await h.selectText(h.scene.storyId, at, at);
      await h.settle();
    }
    expect(asked.filter((a) => a !== "caretGeometry")).toEqual([]);
    expect(asked.length).toBeLessThanOrEqual(3);
    expect(name()).toBe("Headline · insertion point");
  });
});

describe("DL-09.17 — the text range: target, face, ink, Local with its reset, the baseline bracket, ↗ per group", () => {
  test("Reset 106 pt to the inherited 112 pt: tracking and the italic word keep theirs, and the four words stay selected", async () => {
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 20);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    // The target names the highlighted words, not the frame.
    expect(bar(h).querySelector("[data-bar-target-name]")!.textContent).toBe(
      "Headline · 4 words",
    );
    expect(shown(select(h, "paragraph-style"))).toBe("Feature title");
    expect(shown(select(h, "character-style"))).toBe("None");
    // Face: "notes" is italic, the rest is not.
    expect(select(h, "font-face").getAttribute("data-field-standing")).toBe(
      "mixed",
    );
    // Ink: the swatch and its colour.
    const ink = bar(h).querySelector<HTMLElement>("[data-ink]")!;
    expect(ink.getAttribute("data-ink-swatch")).toBe("Color/Black");
    expect(shown(select(h, "ink"))).toBe("Black");
    expect(ink.getAttribute("data-ink-hex")).toMatch(/^#[0-9a-f]{6}$/i);
    // Leading: local, with what it overrides.
    const leading = control(h, "leading")!;
    expect(
      leading
        .querySelector("[data-field-standing]")!
        .getAttribute("data-field-standing"),
    ).toBe("local");
    expect(leading.querySelector("input")!.value).toBe("106");
    const badge = leading.querySelector<HTMLButtonElement>(
      '[data-local-reset="paged.layout.leading"]',
    )!;
    expect(badge.textContent).toBe("Local");
    expect(badge.getAttribute("aria-label")).toBe(
      "Local · Reset Leading to 112 pt",
    );
    // Every group on the bar carries ↗ to its panel.
    for (const id of entries(h)) {
      expect(
        bar(h).querySelector(`[data-bar-entry="${id}"] [data-bar-detail]`),
      ).not.toBeNull();
    }

    // While leading is focused: the bracket between the first two
    // baselines, 106 pt apart, says the inherited 112 pt.
    expect(h.registries.overlays.get(BASELINE_BRACKET_OVERLAY)).toBeUndefined();
    await h.act(() => leading.querySelector("input")!.focus());
    await h.settle();
    const bracket = h.root.querySelector("[data-baseline-bracket]")!;
    expect(bracket).not.toBeNull();
    expect(
      Number(bracket.getAttribute("data-bracket-to")) -
        Number(bracket.getAttribute("data-bracket-from")),
    ).toBeCloseTo(106, 1);
    expect(bracket.querySelector("[data-bracket-label]")!.textContent).toBe(
      "Inherited 112 pt",
    );
    await h.act(() => leading.querySelector("input")!.blur());
    expect(h.registries.overlays.get(BASELINE_BRACKET_OVERLAY)).toBeUndefined();

    // Clear just leading from its Local badge: ONE write, the override off.
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    const from = h.mark();
    await h.click(
      control(h, "leading")!.querySelector(
        '[data-local-reset="paged.layout.leading"]',
      )!,
    );
    expect(h.mutations(from)).toEqual([
      {
        op: "clearProperty",
        args: { address: range(h, 0, 20), path: "characterLeading" },
      } as Mutation,
    ]);
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    expect(await h.get(range(h, 0, 20), "characterLeading")).toEqual({
      type: "length",
      value: 112,
    });
    expect(control(h, "leading")!.querySelector("input")!.value).toBe("112");
    expect(
      control(h, "leading")!.querySelector("[data-local-reset]"),
    ).toBeNull();
    // Tracking and the italic word keep their own values.
    expect(await h.get(range(h, 0, 20), "characterTracking")).toEqual({
      type: "length",
      value: -10,
    });
    expect(await h.get(range(h, 6, 11), "characterFontStyle")).toEqual({
      type: "text",
      value: "Italic",
    });
    // The exact four words are still the selection.
    const sel = selected!;
    expect([sel.storyId, sel.start, sel.end]).toEqual([h.scene.storyId, 0, 20]);
    expect(bar(h).querySelector("[data-bar-target-name]")!.textContent).toBe(
      "Headline · 4 words",
    );
  });
});

describe("text that names no paragraph style", () => {
  test("the select names the style it is set in, not a blank", async () => {
    const h = await mount();
    const storyId = h.scene.otherStory;
    await h.selectText(storyId, 0, 7);
    await h.settle();
    expect(
      await h.get(`storyRange:${storyId}@0..7`, "appliedParagraphStyle"),
    ).toEqual({ type: "text", value: "" });
    expect(shown(select(h, "paragraph-style"))).toBe("[No paragraph style]");
  });
});

describe("DL-09.18 — mixed text: Mixed apart from unresolved and Auto", () => {
  /** "Field" 20 pt, "on paper" in a second family. */
  const mixed = sceneWith(async (m, storyId) => {
    const set = (range: string, path: string, value: unknown) =>
      m({
        op: "set",
        args: { address: `storyRange:${storyId}@${range}`, path, value },
      });
    await set("0..5", "characterFontSize", { type: "length", value: 20 });
    await set("12..20", "characterFontFamily", {
      type: "text",
      value: "Source Serif 4",
    });
  });

  test("Set size to 12 pt across two families and one italic run: both families and the italic run stay", async () => {
    const h = await mount(mixed);
    await h.selectText(h.scene.storyId, 0, 20);
    await h.settle();
    const size = () => control(h, "fontSize")!;
    expect(
      size()
        .querySelector("[data-field-standing]")!
        .getAttribute("data-field-standing"),
    ).toBe("mixed");
    expect(select(h, "font-family").getAttribute("data-field-standing")).toBe(
      "mixed",
    );
    expect(shown(select(h, "font-family"))).toBe("Mixed");
    expect(select(h, "font-face").getAttribute("data-field-standing")).toBe(
      "mixed",
    );

    const undoBefore = (await h.client.undoLog(0)).undoLen;
    const from = h.mark();
    await h.typeInto(size().querySelector("input")!, "12");
    const writes = h.mutations(from);
    expect(writes.length).toBe(1);
    expect(writes[0]!.op).toBe("set");
    expect(
      (writes[0] as { args: { address: string; path: string } }).args,
    ).toMatchObject({
      address: range(h, 0, 20),
      path: "characterFontSize",
    });
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    expect(await h.get(range(h, 0, 20), "characterFontSize")).toEqual({
      type: "length",
      value: 12,
    });
    // Both families and the italic run are as they were.
    expect(await h.get(range(h, 0, 11), "characterFontFamily")).toEqual({
      type: "text",
      value: "Inter",
    });
    expect(await h.get(range(h, 12, 20), "characterFontFamily")).toEqual({
      type: "text",
      value: "Source Serif 4",
    });
    expect(await h.get(range(h, 6, 11), "characterFontStyle")).toEqual({
      type: "text",
      value: "Italic",
    });
    expect(select(h, "font-family").getAttribute("data-field-standing")).toBe(
      "mixed",
    );
  });

  test("a value not read yet is unresolved, never Mixed or Auto, and writes nothing", async () => {
    const h = await mount(mixed);
    // The other story's values are held back: the fields cannot know them.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const objects = (
      h.objects.model as unknown as {
        objects: { get: (address: string, path: string) => Promise<unknown> };
      }
    ).objects;
    const get = objects.get.bind(objects);
    objects.get = async (address, path) => {
      if (address.includes(h.scene.otherStory)) await held;
      return get(address, path);
    };
    await h.selectText(h.scene.otherStory, 0, 7);
    await h.settle();
    const size = () => control(h, "fontSize")!;
    const leading = () => control(h, "leading")!;
    const standing = (el: HTMLElement) =>
      el
        .querySelector("[data-field-standing]")!
        .getAttribute("data-field-standing");
    expect(standing(size())).toBe("unresolved");
    expect(standing(leading())).toBe("unresolved");
    expect(size().querySelector("input")!.value).toBe("…");
    expect(size().querySelector("input")!.readOnly).toBe(true);
    expect(select(h, "font-family").getAttribute("data-field-standing")).toBe(
      "unresolved",
    );
    expect(select(h, "font-family").disabled).toBe(true);
    const from = h.mark();
    await h.user.type(size().querySelector("input")!, "30{Enter}");
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    // Read: the size is the story's, the leading Auto (it has none).
    await h.act(async () => release());
    await h.settle();
    expect(standing(size())).not.toBe("unresolved");
    expect(standing(leading())).toBe("auto");
    expect(leading().querySelector("input")!.value).toBe("Auto");
    expect(h.mutations(from)).toEqual([]);
  });
});

describe("DL-09.16 — next text at the caret, apart from the paragraph", () => {
  test("Choose Emphasis at the caret and type one character: only it is Emphasis, the paragraph keeps Feature title", async () => {
    const h = await mount();
    await h.caret(h.scene.storyId, 5);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    // At a caret: Next text, and no character style of a range.
    expect(select(h, "next-text")).not.toBeNull();
    expect(
      bar(h).querySelector('select[data-control-field="character-style"]'),
    ).toBeNull();
    expect(shown(select(h, "next-text"))).toBe("None");
    expect(shown(select(h, "paragraph-style"))).toBe("Feature title");

    // Choosing it writes nothing: it is held for the typing.
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    const from = h.mark();
    await h.choose(select(h, "next-text"), EMPHASIS);
    expect(h.mutations(from)).toEqual([]);
    expect(shown(select(h, "next-text"))).toBe("Emphasis");
    expect(shown(select(h, "paragraph-style"))).toBe("Feature title");

    // One character typed: Emphasis on it alone, one undo step.
    await h.act(async () => {
      await insertAt(h.client, selected!, "x", setSelected);
    });
    await h.settle();
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    const style = async (a: number, b: number) =>
      (await h.get(range(h, a, b), "appliedCharacterStyle")) as {
        value: string;
      };
    expect((await style(5, 6)).value).toBe(EMPHASIS);
    expect((await style(4, 5)).value).not.toBe(EMPHASIS);
    expect((await style(6, 7)).value).not.toBe(EMPHASIS);
    expect(await h.get(range(h, 0, 21), "appliedParagraphStyle")).toEqual({
      type: "text",
      value: STYLE,
    });
    expect(shown(select(h, "paragraph-style"))).toBe("Feature title");
  });
});

describe("DL-09.19 — a missing font: named, its fallback shown, the review changes nothing", () => {
  /** The headline asks for Newsreader, which the document lacks. */
  const missing = sceneWith(async (m, storyId) => {
    await m({
      op: "set",
      args: {
        address: `storyRange:${storyId}@0..20`,
        path: "characterFontFamily",
        value: { type: "text", value: "Newsreader" },
      },
    });
  });

  test("Open the review of its uses, then cancel: the text still asks for Newsreader and the warning stays", async () => {
    // The document's default face, Inter, sets what no face serves.
    const h = await mount(missing, inter());
    const review = h.spyCommand("paged.panel.show.paged.fonts");
    await h.selectText(h.scene.storyId, 0, 20);
    await h.settle();
    const family = () =>
      bar(h).querySelector<HTMLElement>("[data-font-family-control]")!;
    // The select names what the text asks for, never the stand-in.
    expect(family().getAttribute("data-font-missing")).toBe("Newsreader");
    expect(shown(select(h, "font-family"))).toBe("Newsreader (missing)");
    expect(family().querySelector("[data-missing-font-mark]")).not.toBeNull();
    // The face that sets it meanwhile.
    expect(family().querySelector("[data-font-fallback]")!.textContent).toBe(
      "Fallback Inter Regular",
    );
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    const from = h.mark();
    await h.click(family().querySelector("[data-font-review]")!);
    expect(review.length).toBe(1);
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore);
    expect(await h.get(range(h, 0, 20), "characterFontFamily")).toEqual({
      type: "text",
      value: "Newsreader",
    });
    expect(family().getAttribute("data-font-missing")).toBe("Newsreader");
    expect(family().querySelector("[data-missing-font-mark]")).not.toBeNull();
  });
});

describe("DL-09.75 — compact text controls", () => {
  test("At 640 px in German, More by keyboard changes tracking: the four words stay selected and the canvas does not move", async () => {
    setActiveStrings(createStrings("de", BUILT_IN_LOCALES.de));
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 20);
    await h.settle();
    await h.act(() => width.set(640));
    await h.settle();
    const cameraBefore = JSON.stringify(camera);
    // The local change stays in the bar's fixed part, by name.
    expect(
      bar(h).querySelector('[data-local-change="paged.layout.leading"]')!
        .textContent,
    ).toBe("Lokal: Zeilenabstand");
    // Size and leading, shrunk to their label, read their values.
    const label = bar(h).querySelector(
      '[data-bar-entry="paged.layout.sizeLeading"] [data-bar-summary]',
    );
    if (label) expect(label.textContent).toContain("106 pt");
    // Tracking is in More; More opens from the keyboard.
    expect(control(h, "tracking")).toBeNull();
    const more = bar(h).querySelector<HTMLButtonElement>("[data-bar-more]")!;
    await h.act(() => more.focus());
    await h.user.keyboard("{Enter}");
    await h.settle();
    const tracking = bar(h).querySelector<HTMLInputElement>(
      '[data-more-popover] [data-bar-field="paged.layout.tracking"] input',
    )!;
    expect(tracking).not.toBeNull();
    const from = h.mark();
    await h.typeInto(tracking, "-20");
    const writes = h.mutations(from);
    expect(writes.length).toBe(1);
    expect(
      (writes[0] as { args: { address: string; path: string } }).args,
    ).toMatchObject({ address: range(h, 0, 20), path: "characterTracking" });
    expect(await h.get(range(h, 0, 20), "characterTracking")).toEqual({
      type: "length",
      value: -20,
    });
    // The four words are still the selection; the canvas stayed.
    expect([selected!.storyId, selected!.start, selected!.end]).toEqual([
      h.scene.storyId,
      0,
      20,
    ]);
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    expect(JSON.stringify(camera)).toBe(cameraBefore);
  });
});

// ── one text frame (09.13, 09.14) ────────────────────────────────────

const FLOW = "Field notes on paper travel well and keep. ".repeat(14);

interface Thread {
  first: ElementId;
  second: ElementId;
  storyId: string;
}

/** A story threaded through two small frames, running past the second. */
const threadScene: SceneBuilder<Thread> = async ({ client, handle }) => {
  const m = (mutation: unknown) => apply(client, mutation as Mutation);
  await client.registerFont("Inter", inter());
  const pageId = handle.pageIds[0]!;
  const first = (await m({
    op: "insertTextFrame",
    args: { pageId, bounds: [72, 72, 130, 300] },
  }))!.createdId!;
  const storyId = await newestStory(client);
  await m({ op: "insertText", args: { storyId, offset: 0, text: FLOW } });
  await m({
    op: "set",
    args: {
      address: `storyRange:${storyId}@0..${FLOW.length}`,
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  });
  const second = (await m({
    op: "insertTextFrame",
    args: { pageId, bounds: [300, 72, 358, 300] },
  }))!.createdId!;
  await m({
    op: "linkFrames",
    args: { from: String(first.id), to: String(second.id) },
  });
  return { first, second, storyId };
};

type T = PanelHarness<Thread>;

async function mountThread(): Promise<T> {
  localStorage.clear();
  width.set(1680);
  return (await mountPanel(Bar, {
    id: "paged.test.textBar",
    scene: threadScene,
  })) as T;
}

const tbar = (h: T) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const tentries = (h: T) =>
  [...tbar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]")].map(
    (e) => e.getAttribute("data-bar-entry"),
  );

describe("DL-09.13 — a text frame: its level, Edit text, columns and thread", () => {
  test("Enter the second frame's text and leave it: the same frame is selected again and the view stays still", async () => {
    const h = await mountThread();
    await h.select([h.scene.first]);
    await h.settle();
    expect(tbar(h).getAttribute("data-bar-contexts")).toContain(
      BAR_CONTEXT.textFrame,
    );
    expect(tentries(h)).toContain("paged.layout.textFrame");
    expect(
      tbar(h)
        .querySelector("[data-thread-state]")!
        .getAttribute("data-thread-state"),
    ).toBe("continues");
    expect(
      tbar(h).querySelector('[data-bar-field="paged.layout.columns"] input'),
    ).not.toBeNull();

    await h.select([h.scene.second]);
    await h.settle();
    expect(
      tbar(h)
        .querySelector("[data-thread-state]")!
        .getAttribute("data-thread-state"),
    ).toBe("overset");
    // The frame's own text starts where its first line does.
    const lines = (await h.client.lineEvidence({ story: h.scene.storyId }))
      .lines;
    const own = lines.filter((l) => l.frameId === String(h.scene.second.id));
    expect(own.length).toBeGreaterThan(0);
    const start = Math.min(...own.map((l) => l.caretStart));
    expect(start).toBeGreaterThan(0);

    const view = JSON.stringify(camera);
    const from = h.mark();
    await h.click(tbar(h).querySelector('[data-control-field="edit-text"]')!);
    await h.settle();
    expect([selected?.storyId, selected?.start, selected?.end]).toEqual([
      h.scene.storyId,
      start,
      start,
    ]);
    expect(tbar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    // Back to the frame by the target's level: that frame, no other.
    await h.click(tbar(h).querySelector('[data-target-level="frame"]')!);
    await h.settle();
    expect(selected).toBeNull();
    expect(tbar(h).getAttribute("data-bar-contexts")).toContain(
      BAR_CONTEXT.textFrame,
    );
    expect(
      tbar(h)
        .querySelector("[data-thread-state]")!
        .getAttribute("data-thread-state"),
    ).toBe("overset");
    // The level's Text goes to the same place as Edit text.
    await h.click(tbar(h).querySelector('[data-target-level="text"]')!);
    await h.settle();
    expect([selected?.start, selected?.end]).toEqual([start, start]);
    await h.click(tbar(h).querySelector('[data-target-level="frame"]')!);
    await h.settle();
    expect(JSON.stringify(camera)).toBe(view);
    expect(h.mutations(from)).toEqual([]);
  });
});

describe("DL-09.14 — an overset frame: its hidden lines, Show text, Continue story", () => {
  test("Inspect the hidden lines and dismiss the preview: copy, size and frame stay as they were", async () => {
    const h = await mountThread();
    await h.select([h.scene.second]);
    await h.settle();
    expect(tbar(h).getAttribute("data-bar-contexts")).toContain(
      BAR_CONTEXT.overset,
    );
    const flow = (await h.client.explain(h.scene.second, { aspect: "overset" }))
      .flow!;
    expect(flow.overset).toBe(true);
    expect(flow.oversetLines).toBeGreaterThan(0);
    const count = tbar(h).querySelector("[data-overset-lines]")!;
    expect(count.getAttribute("data-overset-lines")).toBe(
      String(flow.oversetLines),
    );
    expect(count.textContent).toBe(
      `${flow.oversetLines} line${flow.oversetLines === 1 ? "" : "s"}`,
    );

    const whole = range(h, 0, FLOW.length);
    const before = {
      text: JSON.stringify(
        await h.client.lineEvidence({ story: h.scene.storyId }),
      ),
      size: JSON.stringify(await h.get(whole, "characterFontSize")),
      bounds: JSON.stringify(await h.client.elementGeometry([h.scene.second])),
      undo: (await h.client.undoLog(0)).undoLen,
    };
    const from = h.mark();
    const show = tbar(h).querySelector<HTMLButtonElement>(
      '[data-control-field="show-overset"]',
    )!;
    await h.click(show);
    await h.settle();
    const preview = tbar(h).querySelector("[data-overset-preview]")!;
    expect(preview).not.toBeNull();
    expect(
      [...preview.querySelectorAll("[data-overset-line]")].map(
        (l) => l.textContent,
      ),
    ).toEqual(flow.oversetPreview ?? []);
    expect(document.activeElement?.hasAttribute("data-overset-close")).toBe(
      true,
    );
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(tbar(h).querySelector("[data-overset-preview]")).toBeNull();
    expect(document.activeElement).toBe(show);
    // Nothing was written: the copy, its size and the frame are as they were.
    expect(h.mutations(from)).toEqual([]);
    expect((await h.client.undoLog(0)).undoLen).toBe(before.undo);
    expect(
      JSON.stringify(await h.client.lineEvidence({ story: h.scene.storyId })),
    ).toBe(before.text);
    expect(JSON.stringify(await h.get(whole, "characterFontSize"))).toBe(
      before.size,
    );
    expect(
      JSON.stringify(await h.client.elementGeometry([h.scene.second])),
    ).toBe(before.bounds);
    expect(tbar(h).getAttribute("data-bar-contexts")).toContain(
      BAR_CONTEXT.overset,
    );
  });
});

describe("the loaded thread's bar (09.15)", () => {
  test("Continue story loads it: From, Remaining, Destination, Link here and Cancel, with Pages still there", async () => {
    const h = await mountThread();
    await h.select([h.scene.second]);
    await h.settle();
    const flow = (await h.client.explain(h.scene.second, { aspect: "overset" }))
      .flow!;
    await h.click(
      tbar(h).querySelector('[data-control-field="continue-story"]')!,
    );
    await h.settle();
    expect(threading!.loaded?.sourceFrameId).toBe(String(h.scene.second.id));
    expect(tbar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.thread);
    expect(tentries(h)).toContain("paged.layout.thread");
    expect(tentries(h)).toContain("paged.layout.pages");
    const field = (id: string) =>
      tbar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`)!;
    expect(field("thread-from").textContent).toBe("Page 1");
    expect(field("thread-remaining").getAttribute("data-remaining-lines")).toBe(
      String(flow.oversetLines),
    );
    expect(field("thread-destination").getAttribute("data-destination")).toBe(
      "none",
    );
    // What the controller finds under the pointer, said on the bar.
    await h.act(() =>
      threading!.setDestination({
        frameId: String(h.scene.first.id),
        pageId: h.handle!.pageIds[0]!,
        eligible: false,
        reason: "inThread",
      }),
    );
    expect(field("thread-destination").textContent).toBe(
      "Frame on page 1: it already continues a story",
    );
    expect(field("thread-link-here").getAttribute("data-link-here")).toBe(
      "refused",
    );
    const from = h.mark();
    await h.click(field("thread-cancel"));
    await h.settle();
    expect(threading!.loaded).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(tbar(h).getAttribute("data-bar-contexts")).toContain(
      BAR_CONTEXT.overset,
    );
  });
});
