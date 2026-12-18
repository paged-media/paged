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

// Direct Layout 28.10 — the Animations pane by keyboard, RENDERED
// (happy-dom) against the real engine with PowerPoint's `motion` deck open.
// The builds slide is first set up as the brief's example (the first effect
// at 0.40 s, the second After Previous for 0.75 s); then the second effect
// is chosen with the arrow keys and its delay typed as 0.20 and Enter: it
// now starts at 0.60 s and ends at 1.35 s after click 1, said in words in
// the options, in a pane that does not scroll sideways. Alt+Down moves an
// effect and names its new predecessor; one undo puts it back.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { covers } from "@paged-media/test-kit";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { ANIMATIONS_PANEL_ID } from "../../src/anim/pane";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;
let view: ReturnType<typeof mount>;

beforeEach(async () => {
  d = await openDeck("motion");
  const pages = await d.pageIds();
  d.setActivePage(pages[4]);
  view = mount(d.panel(ANIMATIONS_PANEL_ID));
  await waitFor(() => expect(rows().length).toBe(4), { timeout: 10_000 });
  await settle();
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

const rows = () => [
  ...view.container.querySelectorAll<HTMLElement>("[data-animation-row]"),
];
const q = <T extends HTMLElement>(s: string) =>
  view.container.querySelector<T>(s)!;
const field = (which: "delay" | "duration") =>
  q<HTMLInputElement>(`[data-animation-${which}] input`);
const when = () => q("[data-animation-when]").textContent;

/** Type `value` into a numeric field and press Enter. */
async function type(input: HTMLInputElement, value: string) {
  await drive(() => {
    input.focus();
    fireEvent.change(input, { target: { value } });
  });
  await drive(() => fireEvent.keyDown(input, { key: "Enter" }));
  await settle();
}

describe("the Animations pane by keyboard (Direct Layout 28.10)", () => {
  it("DL-28.10 — the second delay typed as 0.20 s by keyboard: it starts at 0.60 s and ends at 1.35 s after click 1, in a pane that does not scroll sideways", async () => {
    covers("panel:media.paged.slide.panel.animations");
    // The brief's example: the first effect at 0.40 s; the second After
    // Previous, 0.75 s long.
    await drive(() => fireEvent.click(rows()[0]!));
    await type(field("delay"), "0.4");
    await waitFor(() =>
      expect(when()).toBe("Starts 0.40 s after click 1 and ends at 0.40 s."),
    );
    await drive(() => fireEvent.click(rows()[1]!));
    await drive(() =>
      fireEvent.change(q<HTMLSelectElement>("[data-animation-start]"), {
        target: { value: "after" },
      }),
    );
    await settle();
    await type(field("duration"), "0.75");
    await waitFor(() =>
      expect(when()).toBe("Starts 0.40 s after click 1 and ends at 1.15 s."),
    );

    // By keyboard: the first effect, Down to the second, its delay 0.20.
    await drive(() => fireEvent.click(rows()[0]!));
    await drive(() => {
      rows()[0]!.focus();
      fireEvent.keyDown(rows()[0]!, { key: "ArrowDown" });
    });
    expect(rows()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(rows()[1]!);
    expect(q("[data-animation-previous]").textContent).toBe(
      "Previous effect · Appear · 4",
    );
    await type(field("delay"), "0.20");
    await waitFor(() =>
      expect(when()).toBe("Starts 0.60 s after click 1 and ends at 1.35 s."),
    );
    expect(field("delay").value).toBe("0.2");
    // The sequence stays in view: the rows' text column shrinks rather
    // than pushing the timeline out, and the pane never scrolls sideways.
    expect(rows()[1]!.style.gridTemplateColumns).toBe(
      "18px minmax(0, 1fr) 90px",
    );
    expect(q("[data-animations-panel]").style.overflowX).toBe("hidden");
    expect(rows().length).toBe(4);
  });

  it("moves an effect with Alt+Down and names what it now plays after; one undo puts it back", async () => {
    covers("panel:media.paged.slide.panel.animations");
    const before = rows().map((r) => r.textContent);
    await drive(() => fireEvent.click(rows()[1]!));
    await drive(() =>
      fireEvent.keyDown(rows()[1]!, { key: "ArrowDown", altKey: true }),
    );
    await waitFor(() =>
      expect(q("[data-animations-status]").textContent).toBe(
        "Fade · 5 now plays after Fade · 6.",
      ),
    );
    await waitFor(() =>
      expect(rows()[2]!.getAttribute("aria-selected")).toBe("true"),
    );
    await d.host.document.undo();
    await waitFor(() =>
      expect(rows().map((r) => r.textContent)).toEqual(before),
    );
  });
});
