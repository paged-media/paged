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

// The Direct Layout control bar (editor ADR 1254) over the real engine:
// the shell's `ControlBar` drawing the host's controls
// (`src/control-bar/contributions.tsx`) in each context, with More,
// Customize, the target chip and the recovering boundary.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import {
  barPinsOf,
  createValueStore,
  useRegistries,
  useTool,
} from "@paged-media/shell";
import {
  BAR_CONTEXT,
  barArrangementOf,
  ControlBar,
  pinControl,
} from "@paged-media/shell/control-bar-ui";
import { useEffect, useSyncExternalStore } from "react";

import { viewCommands } from "../../src/commands/app/view";
import { registerHostControls } from "../../src/control-bar/contributions";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const width = createValueStore(1680);

/** The tool in hand, read beside the bar (the tool rail's state). */
let toolInHand: string | null = null;

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const w = useSyncExternalStore(width.subscribe, width.get, width.get);
  const { effectiveTool } = useTool();
  useEffect(() => {
    toolInHand = effectiveTool;
  });
  return <ControlBar width={w} />;
}

async function mount(document?: "none") {
  // The arrangement is stored; each test starts from none.
  localStorage.clear();
  width.set(1680);
  return (await mountPanel(Bar, {
    id: "paged.test.controlBar",
    ...(document ? { document } : { scene: richScene }),
  })) as H;
}

/** A click on an element that must be there. */
async function press(
  h: { click(el: Element): Promise<void> },
  el: Element | null,
) {
  expect(el).not.toBeNull();
  await h.click(el!);
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const entries = (h: H) =>
  [...bar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]")].map(
    (e) => e.getAttribute("data-bar-entry"),
  );

describe("DL-09.01 — the empty editor: entry actions at once, no page, zoom or proof action", () => {
  test("Open, Open recent and Help beside the empty page's New document; cancelling Open leaves the focus on Open", async () => {
    const h = await mount("none");
    const opened = h.spyCommand("paged.file.openIdml");
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.empty);
    expect(entries(h)).toEqual(["paged.layout.start"]);
    const labels = [
      ...bar(h).querySelectorAll("[data-bar-entry] button[data-command]"),
    ].map((b) => b.getAttribute("data-command"));
    expect(labels).toEqual([
      "paged.file.openIdml",
      "paged.file.openRecent",
      "paged.help.topic.shortcuts",
    ]);
    const open = bar(h).querySelector<HTMLButtonElement>(
      'button[data-command="paged.file.openIdml"]',
    )!;
    open.focus();
    await press(h, open);
    // The spy resolves at once: the dialog was cancelled.
    expect(opened).toHaveLength(1);
    expect(document.activeElement).toBe(open);
    // No page, zoom or proof action.
    for (const sel of [
      "[data-control-page]",
      '[data-cockpit-action="design-bleed"]',
      '[data-cockpit-action="preview-toggle"]',
    ])
      expect(bar(h).querySelector(sel)).toBeNull();
    expect(bar(h).querySelector("[data-bar-target-name]")!.textContent).toBe(
      "No document",
    );
    // Each name once: the button says it, no caption repeats it.
    expect(bar(h).textContent!.match(/No document/g)).toHaveLength(1);
    // New document stands on the empty canvas, and only there.
    expect(bar(h).textContent).not.toContain("New document");
  });
});

/** Five pages, the first section numbered in lower-case Roman. */
const romanScene: SceneBuilder<{ pages: string[]; names: string[] }> = async ({
  client,
  handle,
}) => {
  let last = handle.pageIds[0]!;
  for (let i = 0; i < 4; i++) {
    const r = await apply(client, {
      op: "insertPage",
      args: { afterPageId: last, masterId: null },
    } as never);
    last = (r as { createdPages?: string[] }).createdPages?.[0] ?? last;
  }
  await apply(client, {
    op: "insertSection",
    args: { atPage: handle.pageIds[0], prefix: "" },
  } as never);
  const [section] = (await client.collection("sections")) as Array<{
    selfId: string;
  }>;
  await apply(client, {
    op: "set",
    args: {
      address: `section:${section!.selfId}`,
      path: "numberingStyle",
      value: { type: "text", value: "LowerRoman" },
    },
  } as never);
  const rows = (await client.collection("pages")) as Array<{
    selfId: string;
    name: string;
  }>;
  return { pages: rows.map((r) => r.selfId), names: rows.map((r) => r.name) };
};

describe("DL-09.03 — the document, nothing selected: Go to by folio; Bleed is a view", () => {
  test("typing iv reaches page 4 of Roman front matter; the size opens page setup; toggling bleed writes nothing", async () => {
    localStorage.clear();
    width.set(1680);
    const reached: string[] = [];
    const h = await mountPanel(Bar, {
      id: "paged.test.controlBar",
      scene: romanScene,
      registries: (r) => {
        const go = viewCommands({
          goToPageId: (id: string) => reached.push(id),
        } as never).find((c) => c.id === "paged.view.goToPage")!;
        r.commands.register(go);
      },
    });
    expect(h.scene.names.slice(0, 5)).toEqual(["i", "ii", "iii", "iv", "v"]);
    const b = h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
    expect(b.getAttribute("data-bar-context")).toBe(BAR_CONTEXT.document);
    // The page under the camera, of all of them.
    expect(b.querySelector("[data-control-page]")!.textContent).toMatch(
      /^\d+ \/ 5$/,
    );
    const field = b.querySelector<HTMLInputElement>(
      '[data-control-field="go-to-page"]',
    )!;
    await h.user.type(field, "iv{Enter}");
    await h.settle();
    expect(reached).toEqual([h.scene.pages[3]!]);
    // The size readout opens page setup.
    const setup = h.spyCommand("paged.panel.show.paged.document-setup");
    await press(h, b.querySelector('[data-control-field="page-size"]')!);
    expect(setup).toHaveLength(1);
    // Show bleed is a view: the document's bleed is not written.
    const bleed = () =>
      b.querySelector<HTMLElement>('[data-cockpit-action="design-bleed"]')!;
    const from = h.mark();
    await press(h, bleed());
    expect(bleed().hasAttribute("data-on")).toBe(true);
    await press(h, bleed());
    expect(bleed().hasAttribute("data-on")).toBe(false);
    expect(h.mutations(from)).toEqual([]);
    // No object, text or tool controls: the new objects' defaults
    // (Direct Layout 09.26) are the document's.
    expect(
      [...b.querySelectorAll(":scope > [data-bar-entry]")].map((e) =>
        e.getAttribute("data-bar-entry"),
      ),
    ).toEqual([
      "paged.layout.pages",
      "paged.layout.newObjects",
      "paged.layout.view",
    ]);
  });
});

describe("the bar in its contexts", () => {
  test("a rectangle: two rows, label over field; X / Y / W / H about the shared point; a property field writes through host.objects; the stroke opens the Stroke panel", async () => {
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.object);
    expect(entries(h)).toEqual([
      "paged.layout.transform",
      "paged.layout.fill",
      "paged.layout.stroke",
      "paged.layout.rotationOpacity",
      "paged.layout.arrange",
    ]);
    // The stroke's weight is on the bar; its ↗ opens the Stroke panel,
    // where the dash, the gap's colour and the arrowheads are.
    expect(
      bar(h)
        .querySelector(
          '[data-bar-entry="paged.layout.stroke"] [data-bar-detail]',
        )!
        .getAttribute("data-bar-detail"),
    ).toBe("paged.stroke");
    const transform = bar(h).querySelector(
      '[data-bar-entry="paged.layout.transform"]',
    )!;
    const labels = [
      ...transform.querySelectorAll("[data-bar-field] > span:first-child"),
    ].map((s) => s.textContent);
    expect(labels).toEqual(["Origin", "X", "Y", "W", "H", "Link"]);
    expect(
      transform
        .querySelector("[data-bar-detail]")!
        .getAttribute("data-bar-detail"),
    ).toBe("paged.object-transform");
    expect(bar(h).querySelector("[data-bar-target-name]")!.textContent).toBe(
      "Rectangle",
    );
    const opacity = bar(h).querySelector<HTMLInputElement>(
      '[data-control-field="paged.layout.opacity"] input',
    )!;
    const from = h.mark();
    await h.typeInto(opacity, "40");
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { path?: string };
    }>;
    expect(sent.map((m) => [m.op, m.args.path])).toEqual([
      ["set", "frameOpacity"],
    ]);
  });

  test("two objects: Align joins the bar and aligns against the Align panel's reference", async () => {
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(entries(h)).not.toContain("paged.layout.align");
    await h.select([h.scene.rect, h.scene.oval]);
    expect(entries(h)).toContain("paged.layout.align");
    const align = h.spyCommand("paged.align.objects");
    await press(h, bar(h).querySelector('[data-cockpit-action="align-left"]'));
    expect(align).toHaveLength(1);
    expect((align[0] as { kind: string }).kind).toBe("left");
  });

  test("a locked object: the locked group first, with the lock's reason and its unlock", async () => {
    const h = await mount();
    await h.select([h.scene.locked]);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-contexts")!.split(" ")).toEqual([
      BAR_CONTEXT.locked,
      BAR_CONTEXT.object,
    ]);
    expect(entries(h)[0]).toBe("paged.layout.locked");
    expect(
      bar(h)
        .querySelector('[data-control-field="lock-action"] [data-lock-action]')!
        .getAttribute("data-lock-action"),
    ).toBe("unlockItem");
  });

  test("a text range: the target chip counts the words, and Frame | Text moves between the frame and its text", async () => {
    const h = await mount();
    const frame = h.scene.textFrame as unknown as { kind: string; id: unknown };
    await h.mutate({
      op: "set",
      args: {
        address: `${frame.kind}:${frame.id}`,
        path: "itemName",
        value: { type: "text", value: "Headline" },
      },
    } as never);
    await h.selectText(h.scene.storyId, 0, 11);
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    expect(entries(h).slice(0, 3)).toEqual([
      "paged.layout.paragraphStyle",
      "paged.layout.font",
      "paged.layout.sizeLeading",
    ]);
    await h.settle();
    expect(bar(h).querySelector("[data-bar-target-name]")!.textContent).toBe(
      "Headline · 2 words",
    );
    const level = bar(h).querySelector("[data-bar-target-level]")!;
    expect(level.getAttribute("data-bar-target-level")).toBe("text");
    await press(h, level.querySelector('[data-target-level="frame"]')!);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.object);
    expect(
      bar(h)
        .querySelector("[data-bar-target-level]")!
        .getAttribute("data-bar-target-level"),
    ).toBe("frame");
    await press(
      h,
      bar(h).querySelector(
        '[data-bar-target-level] [data-target-level="text"]',
      )!,
    );
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
  });
});

describe("More, Customize and the boundary", () => {
  test("a profile takes a control off the bar by its id or its group's, and it is in no More", async () => {
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 11);
    await h.settle();
    const leading = () => bar(h).querySelector('[aria-label="Leading"]');
    expect(leading()).not.toBeNull();
    expect(entries(h)).toContain("paged.layout.trackingKerning");
    await h.act(() =>
      h.registries.features.disable([
        "control:paged.layout.leading",
        "control:paged.layout.trackingKerning",
      ]),
    );
    await h.settle();
    expect(leading()).toBeNull();
    expect(entries(h)).toContain("paged.layout.sizeLeading");
    expect(entries(h)).not.toContain("paged.layout.trackingKerning");
    const more = bar(h).querySelector("[data-bar-more]");
    if (more) await press(h, more);
    expect(document.body.textContent).not.toContain("Tracking");
  });

  test("a narrow bar moves whole groups into More, counted, searchable, in the bar's order", async () => {
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 11);
    await h.act(() => width.set(900));
    const more = bar(h).querySelector<HTMLButtonElement>("[data-bar-more]")!;
    expect(more).not.toBeNull();
    const count = Number(more.getAttribute("data-more-count"));
    expect(count).toBeGreaterThan(0);
    expect(entries(h)).toContain("paged.layout.paragraphStyle");
    await press(h, more);
    const pop = bar(h).querySelector("[data-more-popover]")!;
    const inMore = [...pop.querySelectorAll("[data-more-entry]")].map((e) =>
      e.getAttribute("data-more-entry"),
    );
    // In the bar's order.
    const order = [
      "paged.layout.paragraphStyle",
      "paged.layout.font",
      "paged.layout.sizeLeading",
      "paged.layout.trackingKerning",
      "paged.layout.alignment",
      "paged.layout.characterStyle",
      "paged.layout.textFill",
      "paged.layout.openType",
    ];
    const idx = inMore.map((id) => order.indexOf(id!));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    await h.user.type(
      pop.querySelector<HTMLInputElement>("[data-more-search]")!,
      "Lig",
    );
    await h.settle();
    expect(
      [...pop.querySelectorAll("[data-bar-field]")].map((f) =>
        f.getAttribute("data-bar-field"),
      ),
    ).toEqual(["paged.layout.ligatures"]);
  });

  test("a name is on the bar and in More once: no label over the button that says it, no heading over the one field of its name", async () => {
    const h = await mount();
    const bleed = bar(h).querySelector(
      '[data-bar-field="paged.layout.bleed"]',
    )!;
    expect(bleed.textContent).toBe("Bleed");
    // A label that says something else stays.
    const proof = bar(h).querySelector(
      '[data-bar-field="paged.layout.preview"]',
    )!;
    expect(proof.querySelector(".pg-bar-label-name")!.textContent).toBe(
      "Preview",
    );
    width.set(420);
    await h.select([h.scene.rect]);
    await h.settle();
    await press(h, bar(h).querySelector("[data-bar-more]"));
    const more = (id: string) =>
      bar(h).querySelector(`[data-more-entry="${CSS.escape(id)}"]`)!
        .textContent!;
    expect(more("paged.layout.fill").match(/Fill/g)).toHaveLength(1);
    expect(more("paged.layout.rotationOpacity")).toContain(
      "Rotation and opacity",
    );
  });

  test("a group the bar shows as its label opens in More with its fields, and More's search finds them", async () => {
    const h = await mount();
    await h.select([h.scene.rect]);
    // Narrow the window until a group folds to its label and summary.
    let label: HTMLElement | null = null;
    for (let w = 1680; w >= 400 && !label; w -= 40) {
      await h.act(() => width.set(w));
      label = bar(h).querySelector<HTMLElement>('[data-bar-mode="label"]');
    }
    expect(label).not.toBeNull();
    const id = label!.getAttribute("data-bar-entry")!;
    await press(h, label!.querySelector("[data-bar-label-open]"));
    const pop = () => bar(h).querySelector("[data-more-popover]")!;
    const section = pop().querySelector(
      `[data-more-entry="${CSS.escape(id)}"]`,
    );
    expect(section).not.toBeNull();
    const fields = [...section!.querySelectorAll("[data-bar-field]")].map((f) =>
      f.getAttribute("data-bar-field")!,
    );
    expect(fields.length).toBeGreaterThan(0);
    // Searched by a field's own name from an empty query, it is found too.
    const search = pop().querySelector<HTMLInputElement>("[data-more-search]")!;
    await h.user.clear(search);
    const name = section!
      .querySelector(`[data-bar-field="${CSS.escape(fields[0]!)}"]`)!
      .closest("[data-bar-field]")!
      .querySelector(".pg-bar-label-name")!.textContent!;
    await h.user.type(search, name);
    await h.settle();
    expect(
      [...pop().querySelectorAll("[data-bar-field]")].map((f) =>
        f.getAttribute("data-bar-field"),
      ),
    ).toContain(fields[0]);
  });

  test("DL-07.05 — tracking typed on the bar moves into More with its draft and focus; Escape reverts it to −20, the words stay selected, no undo step", async () => {
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 11);
    const field = () =>
      bar(h).querySelector<HTMLInputElement>(
        '[data-bar-field="paged.layout.tracking"] input',
      );
    // Tracking −20 on the selected words, set through the bar.
    await h.typeInto(field()!, "-20");
    expect(field()!.value).toContain("20");
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    await h.user.clear(field()!);
    await h.user.type(field()!, "50");
    // The window narrows until tracking no longer fits on the bar.
    await h.act(() => width.set(520));
    await h.settle();
    const inMore = bar(h).querySelector<HTMLInputElement>(
      '[data-more-popover] [data-bar-field="paged.layout.tracking"] input',
    )!;
    expect(inMore).not.toBeNull();
    expect(inMore.value).toBe("50");
    expect(document.activeElement).toBe(inMore);
    await h.user.keyboard("{Escape}");
    await h.settle();
    // Still narrow: More stays open with the field in it, its draft gone,
    // the focus on More's trigger (a second Escape closes it).
    expect(document.activeElement?.hasAttribute("data-bar-more")).toBe(true);
    const after = bar(h).querySelector<HTMLInputElement>(
      '[data-more-popover] [data-bar-field="paged.layout.tracking"] input',
    )!;
    expect(after.value).toContain("20");
    expect(after.value).not.toContain("50");
    // The words stay selected: the bar is still the text range's.
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    expect(bar(h).querySelector("[data-bar-target-name]")!.textContent).toBe(
      "Text · 2 words",
    );
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore);
    await h.user.keyboard("{Escape}");
    expect(bar(h).querySelector("[data-more-popover]")).toBeNull();
  });

  test("DL-07.06 — Fractions pinned from search and moved up by keyboard: no text changes, it shows for text only, and resetting the text bar leaves the frame bar and the tool rail as they were", async () => {
    covers("setting:paged.barPins.v1");
    const h = await mount();
    // The frame bar has an arrangement of its own.
    pinControl(h.scope, BAR_CONTEXT.object, "paged.layout.opacity");
    await h.select([h.scene.rect]);
    const frameBar = entries(h);
    expect(frameBar).toContain("pin:paged.layout.opacity");
    await h.selectText(h.scene.storyId, 0, 11);
    // Fractions is offered, not placed, until it is pinned.
    expect(entries(h)).not.toContain("pin:paged.layout.fractions");
    expect(
      bar(h).querySelector('[data-bar-field="paged.layout.fractions"]'),
    ).toBeNull();
    const otf = async () =>
      JSON.stringify(
        await h.get(
          `storyRange:${h.scene.storyId}@0..11`,
          "characterOtfFeatures",
        ),
      );
    const otfBefore = await otf();
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    await press(h, bar(h).querySelector("[data-bar-customize]"));
    const pop = () => bar(h).querySelector("[data-customize-popover]")!;
    await h.user.type(
      pop().querySelector<HTMLInputElement>("[data-customize-search]")!,
      "fractions",
    );
    await h.settle();
    // Search finds it by name; Pin is its own, labelled action.
    expect(
      [...pop().querySelectorAll("[data-customize-found]")].map((e) =>
        e.getAttribute("data-customize-found"),
      ),
    ).toEqual(["paged.layout.fractions"]);
    const pin = pop().querySelector<HTMLButtonElement>(
      '[data-pin-control="paged.layout.fractions"]',
    )!;
    expect(pin.getAttribute("aria-label")).toBe("Pin Fractions");
    const from = h.mark();
    await press(h, pin);
    const order = () =>
      [...pop().querySelectorAll("[data-customize-entry]")].map((e) =>
        e.getAttribute("data-customize-entry"),
      );
    expect(order().at(-1)).toBe("pin:paged.layout.fractions");
    const before = order().indexOf("pin:paged.layout.fractions");
    // Move up by keyboard.
    pop()
      .querySelector<HTMLElement>(
        '[data-move-up="pin:paged.layout.fractions"]',
      )!
      .focus();
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(order().indexOf("pin:paged.layout.fractions")).toBe(before - 1);
    expect(entries(h)).toContain("pin:paged.layout.fractions");
    expect(
      bar(h).querySelector(
        '[data-bar-entry="pin:paged.layout.fractions"] [data-control-field="otf-frac"]',
      ),
    ).not.toBeNull();
    // Pinning and moving added the control without applying it: no
    // write, no undo step, the words' features as they were.
    expect(h.mutations(from)).toEqual([]);
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore);
    expect(await otf()).toBe(otfBefore);
    await press(h, pop().querySelector("[data-customize-done]"));
    // For text only: neither the frame's bar nor the document's shows it.
    await h.leaveText();
    await h.select([h.scene.rect]);
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.object);
    expect(entries(h)).not.toContain("pin:paged.layout.fractions");
    expect(entries(h)).toEqual(frameBar);
    await h.select([]);
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.document);
    expect(entries(h)).not.toContain("pin:paged.layout.fractions");
    // Reset the text bar: the frame bar and the tool rail are untouched.
    const stored = () =>
      Object.fromEntries(
        Object.keys(localStorage)
          .sort()
          .map((k) => [k, localStorage.getItem(k)]),
      );
    const others = (all: Record<string, string | null>) => {
      const bars = JSON.parse(all["paged.barPins.v1"] ?? "{}") as Record<
        string,
        unknown
      >;
      delete bars[BAR_CONTEXT.text];
      return { ...all, "paged.barPins.v1": bars };
    };
    await h.selectText(h.scene.storyId, 0, 11);
    const keptBefore = others(stored());
    const toolBefore = toolInHand;
    await press(h, bar(h).querySelector("[data-bar-customize]"));
    await press(
      h,
      pop().querySelector(`[data-reset-bar="${BAR_CONTEXT.text}"]`),
    );
    expect(order()).not.toContain("pin:paged.layout.fractions");
    expect(entries(h)).not.toContain("pin:paged.layout.fractions");
    expect(h.mutations(from)).toEqual([]);
    // Every stored setting but the text bar's arrangement is as it was:
    // the frame bar's pins, the tool rail's faces and pins.
    expect(others(stored())).toEqual(keptBefore);
    expect(barArrangementOf(h.scope).get()[BAR_CONTEXT.object]?.pins).toEqual([
      "paged.layout.opacity",
    ]);
    expect(barArrangementOf(h.scope).get()[BAR_CONTEXT.text]).toBeUndefined();
    expect(toolInHand).toBe(toolBefore);
    await press(h, pop().querySelector("[data-customize-done]"));
    await h.leaveText();
    await h.select([h.scene.rect]);
    expect(entries(h)).toEqual(frameBar);
  });

  test("search's Pin to bar: the bar takes pins while it is mounted; a path with a control pins it, any other path its field; a forbidden feature drops the pin", async () => {
    const h = await mount();
    const door = barPinsOf(h.scope);
    expect(door.handler()).not.toBeNull();
    const features = ["panel:paged.properties"] as const;
    door.pin({
      control: "characterLeading",
      context: "text",
      label: "Leading",
      features,
    });
    door.pin({
      control: "characterBaselineShift",
      context: "text",
      label: "Baseline shift",
      features,
    });
    const text = () => barArrangementOf(h.scope).get()[BAR_CONTEXT.text];
    expect(text()?.pins).toEqual([
      "paged.layout.leading",
      "property:characterBaselineShift",
    ]);
    expect(text()?.notes?.["property:characterBaselineShift"]).toEqual({
      label: "Baseline shift",
      features: [...features],
    });
    // Pinned for text only.
    expect(barArrangementOf(h.scope).get()[BAR_CONTEXT.object]).toBeUndefined();
    await h.selectText(h.scene.storyId, 0, 11);
    expect(entries(h)).toContain("pin:property:characterBaselineShift");
    const shift = bar(h).querySelector(
      '[data-bar-entry="pin:property:characterBaselineShift"]',
    )!;
    expect(shift.textContent).toContain("Baseline shift");
    expect(shift.querySelector("input")).not.toBeNull();
    // The host forbids what the pin needs: it leaves the bar, its record
    // stays for when the feature comes back.
    await h.act(() => h.registries.features.disable("panel:paged.properties"));
    expect(entries(h)).not.toContain("pin:property:characterBaselineShift");
    expect(entries(h)).not.toContain("pin:paged.layout.leading");
    await h.act(() => h.registries.features.reset("panel:paged.properties"));
    expect(entries(h)).toContain("pin:property:characterBaselineShift");
    // A pin the editor does not offer is refused at the door.
    await h.act(() => h.registries.features.disable("panel:paged.properties"));
    door.pin({
      control: "characterSkew",
      context: "text",
      label: "Skew",
      features,
    });
    expect(text()?.pins).not.toContain("property:characterSkew");
    unmountAll();
    expect(door.handler()).toBeNull();
  });

  test("a control that fails disables only itself and offers Reload controls", async () => {
    const h = await mount();
    let fail = true;
    function Broken(): null {
      if (fail) throw new Error("broken control");
      return null;
    }
    await h.act(() => {
      h.registries.controls.register({
        id: "test.broken",
        label: "Broken",
        contexts: [BAR_CONTEXT.document],
        group: "test.broken",
        type: "custom",
        render: Broken,
      });
    });
    const failed = bar(h).querySelector('[data-control-failed="test.broken"]');
    expect(failed).not.toBeNull();
    // The rest of the bar stands.
    expect(entries(h)).toContain("paged.layout.pages");
    fail = false;
    await press(h, failed!.querySelector("[data-reload-controls]")!);
    expect(
      bar(h).querySelector('[data-control-failed="test.broken"]'),
    ).toBeNull();
  });
});
