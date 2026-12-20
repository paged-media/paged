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

// Swatch reference (Direct Layout 11.26), in the Swatches panel over the
// real engine (the panel harness): the destination's active property is
// marked by a check, never by the focus ring; a swatch is referenced by
// identity, so renaming it keeps every use; and the swatches that are no
// ink of their own (None, Paper, Registration) differ by name and symbol.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";

import { SwatchesPanel } from "../../src/panels/color/swatches-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { settleTimers } from "./support/styles";

afterEach(() => unmountAll());

describe("Swatch reference (DL-11.26)", () => {
  const row = (h: PanelHarness<unknown>, id: string) =>
    h.root.querySelector<HTMLElement>(`[data-swatch-id="${CSS.escape(id)}"]`)!;
  const destination = (h: PanelHarness<unknown>, which: string) =>
    h.root.querySelector<HTMLButtonElement>(
      `[data-color-destination="${which}"]`,
    )!;
  const checked = (h: PanelHarness<unknown>) =>
    [...h.root.querySelectorAll("[data-destination-check]")].map((c) =>
      c
        .closest("[data-color-destination]")!
        .getAttribute("data-color-destination"),
    );

  const asList = (h: PanelHarness<unknown>) =>
    h.click(h.root.querySelector<HTMLElement>('[data-swatch-layout="list"]')!);

  test("DL-11.26 — a spot swatch chosen for the text fill and then renamed is still the text's fill, spot and at its tint (a frame's fill keeps its 60 %); the check marks Fill while the focus is on Stroke, and None differs from Black by name and symbol", async () => {
    const h = (await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      scene: richScene,
    })) as PanelHarness<RichScene>;
    const s = h.scene;
    const headline = `storyRange:${s.storyId}@0..5`;
    const frame = `textFrame:${String((s.textFrame as { id: unknown }).id)}`;
    await h.selectText(s.storyId, 0, 5);
    await settleTimers(h);
    const strokeBefore = await h.get(frame, "frameStrokeColor");
    await asList(h);

    // The destination is the text's fill: the check marks Fill.
    await h.click(destination(h, "text"));
    await h.click(destination(h, "fill"));
    expect(checked(h)).toEqual(["text", "fill"]);

    // Choose the spot swatch: the text's fill, at full tint.
    await h.click(row(h, s.spot));
    await settleTimers(h);
    expect(await h.get(headline, "characterFillColor")).toMatchObject({
      value: s.spot,
    });
    // The frame's fill holds the same swatch at 60 %: the use whose tint
    // the rename must keep.
    await h.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "set",
            args: {
              address: frame,
              path: "frameFillColor",
              value: { type: "colorRef", value: s.spot },
            },
          },
          {
            op: "set",
            args: {
              address: frame,
              path: "frameFillTint",
              value: { type: "length", value: 60 },
            },
          },
        ],
      },
    } as never);
    const inkBefore = await h.get(`swatch:${s.spot}`, "color");
    expect(row(h, s.spot).getAttribute("aria-current")).toBe("true");
    expect(
      row(h, s.spot).querySelector("[data-swatch-current-check]"),
    ).not.toBeNull();
    expect(
      row(h, s.spot).querySelector("[data-swatch-identity]")!.textContent,
    ).toBe("Spot");

    // The keyboard's focus on Stroke is not the active property: the check
    // stays on Fill, and the focus is the only thing on Stroke. The chosen
    // swatch is marked by its check, not by the focus colour.
    act(() => destination(h, "stroke").focus());
    expect(document.activeElement).toBe(destination(h, "stroke"));
    expect(destination(h, "fill").getAttribute("aria-pressed")).toBe("true");
    expect(destination(h, "stroke").getAttribute("aria-pressed")).toBe("false");
    expect(checked(h)).toEqual(["text", "fill"]);
    const chip = row(h, s.spot).querySelector<HTMLElement>(
      "[data-swatch-chip]",
    )!;
    expect(chip.style.outline).toBe("");
    expect(row(h, s.spot).style.outline ?? "").toBe("");

    // Rename the swatch in its definition.
    await h.click(
      row(h, s.spot).querySelector<HTMLElement>('[data-action="edit-swatch"]')!,
    );
    await settleTimers(h);
    const name = document.querySelector<HTMLInputElement>(
      "[data-swatch-rename-input]",
    )!;
    await h.typeInto(name, "Fold blue");
    await settleTimers(h);
    const renamed = (
      await h.client.collection<{
        selfId: string;
        name: string;
        kind: string;
      }>("swatches")
    ).find((w) => w.selfId === s.spot)!;
    expect(renamed.name).toBe("Fold blue");
    expect(renamed.kind).toBe("spot");
    // The headline follows the renamed swatch: same swatch, same tint, the
    // spot ink kept; the stroke is unchanged.
    expect(await h.get(headline, "characterFillColor")).toMatchObject({
      value: s.spot,
    });
    expect(await h.get(frame, "frameFillColor")).toMatchObject({
      value: s.spot,
    });
    expect(await h.get(frame, "frameFillTint")).toMatchObject({ value: 60 });
    expect(await h.get(`swatch:${s.spot}`, "color")).toEqual(inkBefore);
    expect(await h.get(frame, "frameStrokeColor")).toEqual(strokeBefore);
    await h.click(h.root.querySelector('[data-action="swatch-back"]')!);
    await settleTimers(h);
    expect(
      row(h, s.spot).querySelector("[data-swatch-name]")!.textContent,
    ).toBe("Fold blue");

    // None, Paper and Registration: each its own name and symbol. None is
    // offered where the destination takes it (the frame's fill).
    await h.click(destination(h, "frame"));
    await settleTimers(h);
    const none = h.root.querySelector<HTMLElement>("[data-swatch-none]")!;
    expect(none.getAttribute("aria-label")).toBe("None · No fill");
    expect(
      none.querySelector('[data-swatch-symbol="none"] svg'),
    ).not.toBeNull();
    // Black, beside it, is an ink: its own name, no symbol of None's.
    const black = h.root.querySelector<HTMLElement>(
      '[data-swatch-kind="black"]',
    )!;
    expect(black.getAttribute("aria-label")).not.toBe(
      none.getAttribute("aria-label"),
    );
    expect(black.querySelector("[data-swatch-symbol]")).toBeNull();
    // (Paper and Registration come with an imported publication: the
    // chooser's own test, packages/shell, holds the four apart.)
  });
});
