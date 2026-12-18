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

// The deck's control bar (Direct Layout 09.67, slide ADR 727) over the real
// engine with a PowerPoint deck open: the controls the bundle contributes
// for its deck context, rendered as the host's bar draws a custom control.
// The transition is the slide in view's alone; its preview starts on the
// slide before, moves into this one, and the editor is back on this slide
// when the preview ends, with nothing written.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type {
  ControlContribution,
  PresentationContext,
} from "@paged-media/plugin-api";

import { parseAddress, toElementId } from "@paged-media/plugin-sdk";

import { NEW_SLIDE_COMMAND } from "../../src/object-model";
import { PREVIEW_BEAT_MS } from "../../src/show/contribute";
import { parseState } from "../../src/slides-model";
import { drive, openDeck, settle, type DeckHarness } from "./harness";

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

const NS = "media.paged.slide.bar";

/** The bar's control `id`, rendered as the host draws a custom control. */
function control(id: string) {
  const c = d.h
    .controlsContributed()
    .find((x: ControlContribution) => x.id === `${NS}.${id}`);
  if (!c?.render) throw new Error(`no control ${id}`);
  const Render = c.render;
  return render(<Render context="slideDeck" placement="bar" compact={false} />);
}

/** Every slide's page state, by page. */
async function states() {
  const pages = await d.h.host.document.collection<{
    selfId: string;
    pluginMetadata?: { key: string; value: string }[];
  }>("pages");
  return pages.map((p) => ({
    id: p.selfId,
    state: parseState(p.pluginMetadata),
  }));
}

describe("the deck's control bar (09.67)", () => {
  it("is contributed for the deck's context, in its groups", () => {
    const ids = d.h.controlsContributed().map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        `${NS}.slide.position`,
        `${NS}.layout.name`,
        `${NS}.insert.picture`,
        `${NS}.insert.shapes`,
        `${NS}.transition.effect`,
        `${NS}.transition.duration`,
        `${NS}.transition.preview`,
        `${NS}.notes.open`,
        `${NS}.show.fromSlide`,
      ]),
    );
    for (const c of d.h.controlsContributed())
      expect(c.contexts).toEqual(["slideDeck"]);
    expect(d.h.controlGroupsContributed().map((g) => g.id)).toEqual([
      `${NS}.slide`,
      `${NS}.layout`,
      `${NS}.insert`,
      `${NS}.transition`,
      `${NS}.notes`,
      `${NS}.show`,
      `${NS}.placeholder`,
    ]);
  });

  it("DL-09.67 — preview the transition into slide 4, then exit: slide 4 stays selected and slide 5's transition is unchanged", async () => {
    covers("command:media.paged.slide.command.slideShowFromCurrent");
    // A deck of at least five slides, slide 5 with a transition of its own.
    while ((await d.pageIds()).length < 5)
      await d.h.host.objects.invoke(NEW_SLIDE_COMMAND, {});
    await settle();
    const ids = await d.pageIds();
    const slide5 = `plugin:media.paged.slide/slide/${ids[4]}`;
    await d.h.host.objects.set(slide5, "transitionKind", "push");
    await d.h.host.objects.set(slide5, "transitionDuration", 750);
    d.setActivePage(ids[3]);
    await settle();

    const position = control("slide.position");
    await waitFor(() =>
      expect(
        position.container.querySelector("[data-deck-bar-slide]")!.textContent,
      ).toBe(`4 of ${ids.length}`),
    );

    // The transition is this slide's alone: one step, slide 5 untouched.
    const effect = control("transition.effect");
    const before = await states();
    await drive(() =>
      fireEvent.change(effect.container.querySelector("select")!, {
        target: { value: "fade" },
      }),
    );
    let now = await states();
    expect(now[3].state.transition?.kind).toBe("fade");
    expect(now[4].state.transition).toEqual(before[4].state.transition);
    await drive(() => d.h.host.document.undo());
    now = await states();
    expect(now).toEqual(before);

    // Preview: the show starts on slide 3 and moves into slide 4.
    const preview = control("transition.preview");
    const button = preview.container.querySelector<HTMLButtonElement>(
      '[data-deck-bar="preview"]',
    )!;
    expect(button.disabled).toBe(false);
    await drive(() => fireEvent.click(button));
    const state = d.h.host.shell.presentation()!;
    expect(state.target).toBe("screen");
    expect(state.options).toEqual({ from: 2, previewOf: ids[3] });
    const [show] = d.h.presentationsContributed();
    const el = document.createElement("div");
    el.setAttribute("data-test-surface", "show");
    el.tabIndex = -1;
    document.body.appendChild(el);
    let exits = 0;
    const ctx: PresentationContext = {
      id: state.id,
      target: state.target,
      role: "show",
      options: state.options,
      window,
      channel: { post() {}, onMessage: () => ({ dispose() {} }) },
      exit: () => void exits++,
    };
    const off = show.render(el, ctx) as () => void;
    await settle();
    const stage = () => el.querySelector<HTMLElement>("[data-show-stage]")!;
    expect(stage().dataset.slideNumber).toBe("3");
    await waitFor(() => expect(stage().dataset.slideNumber).toBe("4"), {
      timeout: PREVIEW_BEAT_MS * 10,
    });
    // Exit the preview (Esc) and leave it.
    await act(async () => {
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(exits).toBe(1);
    d.wentTo.length = 0;
    await act(async () => off());
    await d.h.host.shell.exitPresent();
    await settle();

    // Slide 4 is the slide in view; nothing was written.
    expect(d.wentTo).toEqual([ids[3]]);
    expect(d.h.host.viewport.activePage()).toBe(ids[3]);
    expect(
      position.container.querySelector("[data-deck-bar-slide]")!.textContent,
    ).toBe(`4 of ${ids.length}`);
    now = await states();
    expect(now).toEqual(before);
    expect(now[4].state.transition?.kind).toBe("push");
    expect(now[4].state.transition?.durationMs).toBe(750);
  }, 60_000);

  it("the placeholder group names the selected placeholder's role and layout, and offers the host's picture commands", async () => {
    const P = "plugin:media.paged.slide";
    const role = control("placeholder.role");
    const readout = () =>
      role.container.querySelector<HTMLElement>(
        '[data-deck-bar="placeholder"]',
      )!;
    expect(readout().textContent).toBe("No placeholder selected");
    // The title placeholder of the second slide, selected as a click does.
    const second = d.slides[1]!;
    let title: { item: string; type: unknown } | null = null;
    for (const ph of await d.h.objects.query(`${P}/placeholder`)) {
      const [item] = await d.h.objects.query(`frame:${ph.split("/").pop()}`);
      if (!item) continue;
      const [slide] = await d.h.objects.query(`${item} > ${P}/slide`);
      const type = await d.h.objects.get(ph, "type");
      if (
        slide === second &&
        type.kind === "value" &&
        /itle/.test(String(type.value))
      )
        title = { item, type: type.value };
    }
    expect(title).not.toBeNull();
    const layout = await d.h.objects.get(second, "layout");
    const layoutName =
      layout.kind === "value"
        ? await d.h.objects.get(String(layout.value), "name")
        : null;
    await drive(() =>
      d.host.selection.set([toElementId(parseAddress(title!.item)!)!]),
    );
    await waitFor(() =>
      expect(readout().dataset.placeholderRole).toBe("Title"),
    );
    expect(readout().textContent).toBe(
      `Title · From the layout ${layoutName?.kind === "value" ? layoutName.value : ""}`,
    );
    expect(readout().dataset.placeholderPicture).toBeUndefined();
    // Replace on this slide and Crop are the host's commands on the
    // selected picture; View master is the Slide Master view.
    const group = d.h
      .controlsContributed()
      .filter((c) => c.group === `${NS}.placeholder`);
    expect(
      group.filter((c) => c.type === "action").map((c) => [c.id, c.command]),
    ).toEqual([
      [`${NS}.placeholder.replace`, "paged.picture.replace"],
      [`${NS}.placeholder.crop`, "paged.picture.crop"],
      [`${NS}.placeholder.master`, "media.paged.slide.command.slideMaster"],
    ]);
    // Fit and Focus are the frame's fitting and focal point, the
    // inspector's fields over the selection.
    expect(
      group.filter((c) => c.property).map((c) => [c.id, c.property]),
    ).toEqual([
      [`${NS}.placeholder.fit`, "frameFittingType"],
      [`${NS}.placeholder.focus`, "frameFittingReferencePoint"],
    ]);
    // The picture's controls wait for a picture: a title has none.
    const state = {
      contexts: ["slideDeck", "paged.layout.object"],
      selectionCount: 1,
      editContext: "slideDeck",
    };
    for (const c of group.filter((c) => c.availability))
      expect(c.availability!(state).available).toBe(false);
    for (const c of group.filter((c) => c.availability))
      expect(
        c.availability!({
          ...state,
          contexts: [...state.contexts, "paged.layout.picture"],
        }).available,
      ).toBe(true);
    await drive(() => d.host.selection.set([]));
    await waitFor(() =>
      expect(readout().textContent).toBe("No placeholder selected"),
    );
  });

  it("the first slide has nothing before it to preview from", async () => {
    const ids = await d.pageIds();
    d.setActivePage(ids[0]);
    await settle();
    const preview = control("transition.preview");
    const button = preview.container.querySelector<HTMLButtonElement>(
      '[data-deck-bar="preview"]',
    )!;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe(
      "The first slide has no slide before it to preview from",
    );
  });
});
