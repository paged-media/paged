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

// Direct Layout 28.11 — the SmartArt text panel, RENDERED (happy-dom)
// against the real engine with the PowerPoint-authored `smartart` deck
// open, on its outline diagram (Core with Draw, Sheet, Slide and Web under
// it): point 1.1 gets a line break (PowerPoint's, within the point) and
// is saved; point 1.2 is edited and
// Escape puts it back; only the first changes. The focused point's shape
// is outlined on the slide and its keys are said beside it. The study's
// claim, with a point the layout hides, is smartart-hidden-point.dom.test.tsx
// (no PowerPoint-recorded deck here has one).

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import type { PanelProps } from "@paged-media/plugin-api";

import {
  makeSmartArtPanel,
  outlineNumbers,
  POINT_LAYER_ID,
} from "../../src/panels/smartart-panel";
import { SMARTART_PANEL_ID, SmartArtStore } from "../../src/smartart";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck("smartart");
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

const OUTLINE = { kind: "group", id: "u5f" } as const;

describe("the SmartArt text panel (Direct Layout 28.11)", () => {
  it("saves a line break in point 1.1, Escape leaves point 1.2 as it was, and the focused point's shape is outlined", async () => {
    covers("panel:media.paged.slide.panel.smartart");
    expect(d.panel(SMARTART_PANEL_ID).title).toBe("SmartArt text");
    expect(d.panel(SMARTART_PANEL_ID).aliases).toContain("Text Pane");
    const view = mount(d.panel(SMARTART_PANEL_ID));
    await d.host.selection.set([OUTLINE]);
    const field = (n: string) =>
      view.container.querySelector<HTMLTextAreaElement>(
        `[data-smartart-row="${n}"] textarea`,
      )!;
    await waitFor(() => expect(field("1.2")).not.toBeNull());
    expect(
      [...view.container.querySelectorAll("[data-smartart-row]")].map((r) =>
        r.getAttribute("data-smartart-row"),
      ),
    ).toEqual(["1", "1.1", "1.2", "1.3", "1.4"]);
    const store = new SmartArtStore(d.host, d.model);
    await store.refresh([OUTLINE]);
    const before = store.current()!.points.map((p) => p.text);
    expect(before).toEqual(["Core", "Draw", "Sheet", "Slide", "Web"]);

    // Point 1.1: focus outlines its shape and says its keys.
    const draw = field("1.1");
    await drive(() => {
      draw.focus();
      fireEvent.focus(draw);
    });
    await waitFor(() =>
      expect(
        d.h.overlayLayers().find((l) => l.key.endsWith(POINT_LAYER_ID))?.shapes
          .length,
      ).toBe(1),
    );
    expect(draw.getAttribute("aria-label")).toBe("Point 1.1");
    expect(
      view.container.querySelector("[data-smartart-editing]")!.textContent,
    ).toContain("Enter saves · Shift+Enter adds a line · Escape cancels");
    // Shift+Enter at the end: a line break within the point; then the
    // rest of the line, and Save point.
    draw.setSelectionRange(4, 4);
    await drive(() =>
      fireEvent.keyDown(draw, { key: "Enter", shiftKey: true }),
    );
    expect(draw.value).toBe("Draw\u2028");
    await drive(() =>
      fireEvent.change(draw, { target: { value: "Draw\u2028Vector" } }),
    );
    await drive(() =>
      fireEvent.click(view.container.querySelector("[data-smartart-save]")!),
    );
    await waitFor(async () => {
      await store.refresh([OUTLINE]);
      expect(store.current()!.points[1]!.text).toBe("Draw\u2028Vector");
    });
    await settle();

    // Point 1.2: edited, then Escape.
    const sheet = field("1.2");
    await drive(() => {
      sheet.focus();
      fireEvent.focus(sheet);
    });
    await drive(() =>
      fireEvent.change(sheet, { target: { value: "Spreadsheet" } }),
    );
    await drive(() => fireEvent.keyDown(sheet, { key: "Escape" }));
    expect(sheet.value).toBe("Sheet");
    await drive(() => {
      sheet.blur();
      fireEvent.blur(sheet);
    });
    await settle();

    // Only the first point changed.
    await store.refresh([OUTLINE]);
    expect(store.current()!.points.map((p) => p.text)).toEqual([
      "Core",
      "Draw\u2028Vector",
      "Sheet",
      "Slide",
      "Web",
    ]);
  }, 60_000);

  it("numbers points as an outline", () => {
    covers("panel:media.paged.slide.panel.smartart");
    const p = (depth: number) => ({ id: "", depth, text: "", shown: true });
    expect(outlineNumbers([p(0), p(1), p(2), p(1), p(0), p(1)])).toEqual([
      "1",
      "1.1",
      "1.1.1",
      "1.2",
      "2",
      "2.1",
    ]);
  });

  it("says why a point the layout hides is read-only", async () => {
    covers("panel:media.paged.slide.panel.smartart");
    // A store whose diagram has a point no shape shows: the panel's
    // rendering of it alone (smartart-hidden-point.dom.test.tsx imports one).
    const art = {
      group: OUTLINE,
      points: [
        { id: "a", depth: 0, text: "Shown", shown: true },
        { id: "b", depth: 0, text: "Hidden", shown: false },
      ],
      members: [],
    };
    const fake = {
      current: () => art,
      subscribe: () => () => {},
      setText: async () => true,
    } as unknown as SmartArtStore;
    const Panel = makeSmartArtPanel(d.host, fake);
    const view = render(<Panel {...({} as PanelProps)} />);
    const hidden = view.container.querySelector<HTMLTextAreaElement>(
      '[data-smartart-point="b"]',
    )!;
    expect(hidden.readOnly).toBe(true);
    const reason = view.container.querySelector("[data-smartart-hidden]")!;
    expect(reason.textContent).toBe(
      "Read-only · this layout shows no shape for it",
    );
    expect(hidden.getAttribute("aria-describedby")).toBe(reason.id);
  });
});
