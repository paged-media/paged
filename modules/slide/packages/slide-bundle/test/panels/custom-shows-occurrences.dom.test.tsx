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

// Direct Layout 28.09 — the Custom shows panel addresses each occurrence of
// a slide on its own, RENDERED (happy-dom) against the real engine with a
// PowerPoint deck open: a show that visits slide 4 twice lists two
// occurrences (first and second visit, by title and deck number); moving
// the first down and removing the second leaves slide 4 once in the show
// that plays, and the deck keeps its order. A rename to a name another show
// has is refused, and Escape restores the saved name.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { PresentationContext } from "@paged-media/plugin-api";

import { CustomShows } from "../../src/custom-shows";
import { CUSTOM_SHOWS_PANEL } from "../../src/output/commands";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck();
}, 60_000);

afterEach(() => {
  cleanup();
  for (const el of document.querySelectorAll("[data-test-surface]"))
    el.remove();
  d.dispose();
});

const byLabel = (root: HTMLElement, label: string) => {
  const el = [...root.querySelectorAll<HTMLElement>("[aria-label]")].find(
    (e) => e.getAttribute("aria-label") === label,
  );
  if (!el) throw new Error(`nothing labelled ${label}`);
  return el;
};

async function shown(name: string) {
  const view = mount(d.panel(CUSTOM_SHOWS_PANEL));
  const pick = await waitFor(() => {
    const el = view.container.querySelector<HTMLSelectElement>(
      "[data-custom-show-pick]",
    );
    expect(el).not.toBeNull();
    expect(el!.textContent).toContain(name);
    return el!;
  });
  // The keyboard chooses the show (the list is not the play button).
  const option = [...pick.options].find((o) => o.textContent === name)!;
  await drive(() =>
    fireEvent.change(pick, { target: { value: option.value } }),
  );
  await waitFor(() =>
    expect(
      view.container.querySelector("[data-custom-show-editor]"),
    ).not.toBeNull(),
  );
  await settle();
  return view;
}

describe("the Custom shows panel (Direct Layout 28.09)", () => {
  it("DL-28.09 — moves the first visit of slide 4 down and removes its second; the show plays slide 4 once and the deck keeps its order", async () => {
    covers("panel:media.paged.slide.panel.customShows");
    const ids = await d.pageIds();
    const shows = new CustomShows(d.host);
    await shows.write([
      {
        id: 0,
        name: "Studio visit",
        pages: [ids[2]!, ids[3]!, ids[4]!, ids[3]!],
      },
    ]);
    const view = await shown("Studio visit");
    const rows = () => [
      ...view.container.querySelectorAll<HTMLElement>(
        "[data-custom-show-slide]",
      ),
    ];
    await waitFor(() => expect(rows().length).toBe(4));
    // Each occurrence names its slide by title and deck number, and which
    // visit it is.
    expect(rows().map((r) => r.dataset.customShowSlide)).toEqual([
      "3",
      "4",
      "5",
      "4",
    ]);
    expect(rows()[1]!.textContent).toContain("Deck slide 4 · first visit");
    expect(rows()[3]!.textContent).toContain("Deck slide 4 · second visit");
    expect(rows()[0]!.textContent).toContain("Deck slide 3");
    expect(rows()[0]!.textContent).not.toContain("visit");
    expect(
      rows()[0]!.querySelector("[data-custom-show-title]")!.textContent,
    ).toMatch(/^1 · \S/);
    // Play and Delete show are outside the list; the row's × is Remove
    // from show.
    const list = view.container.querySelector("ol")!;
    expect(list.querySelector("[data-custom-show-play]")).toBeNull();
    expect(list.querySelector("[data-custom-show-delete]")).toBeNull();

    await drive(() =>
      fireEvent.click(
        byLabel(view.container, "Move down · Deck slide 4 · first visit"),
      ),
    );
    await waitFor(async () =>
      expect((await shows.list())[0]!.pages).toEqual([
        ids[2],
        ids[4],
        ids[3],
        ids[3],
      ]),
    );
    await waitFor(() =>
      expect(rows()[2]!.textContent).toContain("first visit"),
    );
    await drive(() =>
      fireEvent.click(
        byLabel(
          view.container,
          "Remove from show · Deck slide 4 · second visit",
        ),
      ),
    );
    await waitFor(async () =>
      expect((await shows.list())[0]!.pages).toEqual([ids[2], ids[4], ids[3]]),
    );
    await waitFor(() => expect(rows().length).toBe(3));
    expect(view.container.textContent).toContain(
      `Reordering here leaves the ${ids.length}-slide deck intact.`,
    );

    // Play show: the presentation plays 3, 5, 4 — slide 4 once.
    const play = view.container.querySelector<HTMLButtonElement>(
      "[data-custom-show-play]",
    )!;
    expect(play.textContent).toBe("Play show");
    await drive(() => fireEvent.click(play));
    const state = await waitFor(() => {
      const s = d.h.host.shell.presentation();
      expect(s).not.toBeNull();
      return s!;
    });
    const [presentation] = d.h.presentationsContributed();
    const el = document.createElement("div");
    el.setAttribute("data-test-surface", "show");
    el.tabIndex = -1;
    document.body.appendChild(el);
    const ctx: PresentationContext = {
      id: state.id,
      target: state.target,
      role: "show",
      options: state.options,
      window,
      channel: undefined as never,
      exit: () => {},
    };
    const off = presentation!.render(el, ctx);
    await settle();
    await act(() => {
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: "g", bubbles: true }),
      );
    });
    const played = [
      ...el.querySelectorAll<HTMLElement>("[data-show-grid-cell]"),
    ].map((c) => c.title);
    expect(played).toEqual(["Go to slide 3", "Go to slide 5", "Go to slide 4"]);
    expect(played.filter((p) => p === "Go to slide 4").length).toBe(1);
    if (typeof off === "function") off();
    // The deck keeps its order.
    expect(await d.pageIds()).toEqual(ids);
  });

  it("refuses a rename to another show's name in words, and Escape restores the saved name", async () => {
    covers("panel:media.paged.slide.panel.customShows");
    const ids = await d.pageIds();
    const shows = new CustomShows(d.host);
    await shows.write([
      { id: 0, name: "Studio visit", pages: [ids[0]!] },
      { id: 1, name: "Board review", pages: [ids[1]!] },
    ]);
    const view = await shown("Studio visit");
    const field = () =>
      view.container.querySelector<HTMLInputElement>(
        "[data-custom-show-name]",
      )!;
    await drive(() =>
      fireEvent.change(field(), { target: { value: "Board review" } }),
    );
    await drive(() => fireEvent.keyDown(field(), { key: "Enter" }));
    expect(
      view.container.querySelector("[data-custom-show-name-error]")!
        .textContent,
    ).toContain("Another show is already named “Board review”.");
    expect((await shows.list()).map((s) => s.name)).toEqual([
      "Studio visit",
      "Board review",
    ]);
    await drive(() => fireEvent.keyDown(field(), { key: "Escape" }));
    expect(field().value).toBe("Studio visit");
    expect(
      view.container.querySelector("[data-custom-show-name-error]"),
    ).toBeNull();
    // A free name is taken, one write.
    await drive(() =>
      fireEvent.change(field(), { target: { value: "Open day" } }),
    );
    await drive(() => fireEvent.keyDown(field(), { key: "Enter" }));
    await waitFor(async () =>
      expect((await shows.list()).map((s) => s.name)).toEqual([
        "Open day",
        "Board review",
      ]),
    );
  });
});
