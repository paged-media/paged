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
// The bars of an application of decks (slide ADR 730) over the real engine:
// the slide's with nothing selected, the text's at a caret, and the row
// under the slide.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import { slidePanels } from "../../src/panels";
import type { Prompt } from "../../src/prompts";
import { parseState } from "../../src/slides-model";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck("placeholders", {
    application: true,
    shell: { openPanel() {}, closePanel() {} } as never,
  });
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

const BAR = "media.paged.slide.bar";

const control = (id: string) => {
  const c = d.h.controlsContributed().find((x) => x.id === `${BAR}.${id}`);
  if (!c) throw new Error(`no control ${id}`);
  return c;
};

const shown = (id: string) => {
  const Render = control(id).render!;
  return render(<Render context="slideDeck" placement="bar" compact={false} />)
    .container;
};

/** The slide at `at`, as the document keeps it. */
async function slide(at: number) {
  const pages = await d.h.host.document.collection<{
    pluginMetadata?: { key: string; value: string }[];
  }>("pages");
  return parseState(pages[at]!.pluginMetadata);
}

describe("the bar of an application of decks", () => {
  it("is New slide, Layout and Transition with nothing selected, and gone with a selection", () => {
    const own = d.h
      .controlsContributed()
      .filter((c) => c.contexts.includes("slideDeck"));
    const offered = (contexts: string[]) =>
      own
        .filter(
          (c) =>
            c.availability?.({
              contexts: ["slideDeck", ...contexts],
              selectionCount: contexts.length,
              editContext: "slideDeck",
            }).available !== false,
        )
        .map((c) => c.id.slice(BAR.length + 1));
    expect(offered([])).toEqual([
      "slide.new",
      "layout.choice",
      "transition.effect",
      "transition.duration",
    ]);
    expect(offered(["paged.layout.text", "paged.layout.caret"])).toEqual([]);
    expect(offered(["paged.layout.object"])).toEqual([]);
  });

  it("gives the slide in view another layout, and says which it has", async () => {
    const before = (await slide(0)).layout;
    const el = shown("layout.choice");
    const select = await waitFor(() => {
      const found = el.querySelector("select")!;
      expect(found.options.length).toBeGreaterThan(5);
      return found;
    });
    await waitFor(() => expect(select.value).toEndWith(`/${before}`));
    const other = [...select.options].find(
      (o) => o.value && o.value !== select.value,
    )!;
    await drive(() =>
      fireEvent.change(select, { target: { value: other.value } }),
    );
    expect(other.value).toEndWith(`/${(await slide(0)).layout}`);
  });

  it("says the slide, the zoom and whether the notes are shown", async () => {
    const items = d.h.statusItemsContributed();
    expect(items.map((i) => i.id.split(".").at(-1))).toEqual([
      "position",
      "notes",
      "zoom",
    ]);
    const item = (id: string) => {
      const Render = items.find((i) => i.id.endsWith(id))!.render;
      return render(<Render editContext="slideDeck" />).container;
    };
    const count = (await d.pageIds()).length;
    expect(item("position").textContent).toBe(`Slide 1 of ${count}`);
    expect(item("zoom").textContent).toBe("100 %");

    const button = item("notes").querySelector("button")!;
    expect(button.getAttribute("aria-pressed")).toBe("false");
    const Notes = d.panel("media.paged.slide.panel.notes").component;
    const panel = render(
      <Notes paged={undefined as never} api={undefined as never} />,
    );
    await settle();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    panel.unmount();
    await settle();
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("the panels of an application of decks", () => {
  it("New slide adds one after the slide in view and goes to it; its menu names the layout", async () => {
    const view = mount(d.panel("media.paged.slide.panel.slides"));
    const before = await d.pageIds();
    const bar = await waitFor(() => {
      const el = view.container.querySelector<HTMLElement>("[data-new-slide]");
      expect(el).not.toBeNull();
      return el!;
    });
    // One button and its menu: the slide's own layout is in the Slide panel.
    expect(bar.querySelectorAll("button, select")).toHaveLength(2);
    await drive(() => fireEvent.click(bar.querySelector("button")!));
    await waitFor(async () =>
      expect((await d.pageIds()).length).toBe(before.length + 1),
    );
    const after = await d.pageIds();
    const added = after.find((p) => !before.includes(p))!;
    expect(after.indexOf(added)).toBe(1);
    await waitFor(() => expect(d.wentTo.at(-1)).toBe(added));

    await drive(() =>
      fireEvent.click(
        bar.querySelector<HTMLElement>("[data-new-slide-layouts]")!,
      ),
    );
    const choices = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ];
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.every((c) => c.textContent!.trim() !== "")).toBe(true);
    await drive(() => fireEvent.click(choices[0]!));
    await waitFor(async () =>
      expect((await d.pageIds()).length).toBe(before.length + 2),
    );
  });

  it("the Slide panel leaves the number to the thumbnails, and names Reset slide", () => {
    const sections = (application: boolean) =>
      slidePanels(application)
        .find((p) => p.id === "media.paged.slide.panel.slide")!
        .sections.map((s) => s.id);
    expect(sections(false)).toContain("position");
    expect(sections(true)).not.toContain("position");
    const text = JSON.stringify(
      d.schemaPanel("media.paged.slide.panel.slide").schema,
    );
    expect(text).toContain("Reset slide");
    expect(text).not.toContain('"index"');
  });
});

describe("the prompts of a new slide", () => {
  it("ask for what is empty, set as the text will be, and go with the first letter", async () => {
    const made = await d.model.run<{ slide: string }>("newSlide", {});
    const slide = made.slide.split("/").at(-1)!;
    const asked = async () =>
      (await d.model.run<{ prompts: Prompt[] }>("prompts", { slide })).prompts;
    const before = await asked();
    expect(before.map((p) => p.type).sort()).toEqual(["body", "title"]);
    const title = before.find((p) => p.type === "title")!;
    // PowerPoint's words, for the layout has none of its own.
    expect(title.text).toBeUndefined();
    expect(title.size).toBeGreaterThan(20);
    expect(title.bounds[3]).toBeGreaterThan(title.bounds[1]);
    expect(title.inset).toHaveLength(4);

    const placeholder = `plugin:media.paged.slide/placeholder/${title.item.id}`;
    await d.h.host.objects.set(placeholder, "content", "A");
    expect((await asked()).map((p) => p.type)).toEqual(["body"]);
    await d.h.host.document.undo();
    expect(await asked()).toEqual(before);
  });
});
