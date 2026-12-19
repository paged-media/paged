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

// The Keyboard focus state of the Direct Layout brief's ch32 matrix on the
// numeric field, in the real browser: the ring's geometry needs layout and
// the cascade, which the DOM lane does not have. The field is one control,
// so the ring goes round its whole box (label, value and unit), 2 px wide,
// outside its border with a gap, in the focus colour, and nothing clips
// it; Tab and Shift+Tab walk the fields in their visual order and back the
// same way; a field reached below the fold of a panel is scrolled fully
// into view, covered by nothing. The DOM lane holds the field's states
// (test/states/field-*.dom.test.tsx).

import { expect, test, type Page } from "@playwright/test";

import { panels } from "../drivers";
import { openPanel } from "../fidelity/canvas-driver";
import { SHELL, openShell, select } from "./harness/shell-surface";

/** What the focused element looks like, measured in the page. */
interface Focused {
  /** The focused element's name (its label, or its tag). */
  name: string;
  /** The numeric field it is the value of, if any. */
  field: null | {
    variant: string;
    outlineStyle: string;
    outlineWidth: number;
    outlineOffset: number;
    outlineColor: number[];
    /** The band of the surface between the ring and the field. */
    boxShadow: string;
    /** The bare input's own ring: none, the field draws it. */
    inputOutline: string;
    /** The ring's outer box lies inside every box that clips it. */
    ringClipped: boolean;
    clips: string[];
    /** The field's box lies inside its scroll container's viewport. */
    fullyInView: boolean;
    /** The element at the field's centre is the field or inside it. */
    uncovered: boolean;
    x: number;
  };
  /** The focus colour of the theme, resolved. */
  focusColor: number[];
}

function measure(page: Page): Promise<Focused> {
  return page.evaluate(() => {
    const rgb = (s: string) =>
      (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const active = document.activeElement as HTMLElement | null;
    const root = document.querySelector<HTMLElement>("[data-paged-editor]")!;
    const probe = document.createElement("span");
    probe.style.color = "var(--pg-focus)";
    root.append(probe);
    const focusColor = rgb(getComputedStyle(probe).color);
    probe.remove();
    const name =
      active?.getAttribute("aria-label") ??
      active?.textContent?.trim().slice(0, 24) ??
      active?.tagName ??
      "";
    const box = active?.closest<HTMLElement>("[data-numeric-field]");
    if (!active || !box || active.tagName !== "INPUT")
      return { name, field: null, focusColor };
    const css = getComputedStyle(box);
    const width = parseFloat(css.outlineWidth);
    const offset = parseFloat(css.outlineOffset);
    const r = box.getBoundingClientRect();
    const reach = width + Math.max(0, offset);
    const ring = {
      top: r.top - reach,
      left: r.left - reach,
      bottom: r.bottom + reach,
      right: r.right + reach,
    };
    let ringClipped = false;
    const clipNotes: string[] = [];
    let scroller: HTMLElement | null = null;
    for (let el = box.parentElement; el; el = el.parentElement) {
      const s = getComputedStyle(el);
      const clips = [s.overflowX, s.overflowY].some((o) => o !== "visible");
      if (!clips) continue;
      if (!scroller && /(auto|scroll)/.test(s.overflowY)) scroller = el;
      const c = el.getBoundingClientRect();
      if (
        ring.top < c.top - 0.5 ||
        ring.left < c.left - 0.5 ||
        ring.bottom > c.bottom + 0.5 ||
        ring.right > c.right + 0.5
      ) {
        ringClipped = true;
        clipNotes.push(
          `${el.tagName}.${el.className.toString().slice(0, 60)} ${s.overflowX}/${s.overflowY} box=${JSON.stringify(c)} ring=${JSON.stringify(ring)}`,
        );
      }
    }
    const view = scroller
      ? scroller.getBoundingClientRect()
      : new DOMRect(0, 0, innerWidth, innerHeight);
    const fullyInView =
      r.top >= view.top - 0.5 &&
      r.bottom <= view.bottom + 0.5 &&
      r.left >= view.left - 0.5 &&
      r.right <= view.right + 0.5;
    const hit = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return {
      name,
      focusColor,
      field: {
        variant: box.getAttribute("data-numeric-field") ?? "",
        outlineStyle: css.outlineStyle,
        outlineWidth: width,
        outlineOffset: offset,
        outlineColor: rgb(css.outlineColor),
        boxShadow: css.boxShadow,
        inputOutline: getComputedStyle(active).outlineStyle,
        ringClipped,
        clips: clipNotes,
        fullyInView,
        uncovered: !!hit && box.contains(hit),
        x: r.left,
      },
    };
  });
}

/** The ring of the field that holds the focus, as the brief draws it. */
function expectRing(m: Focused) {
  const f = m.field!;
  expect(f.outlineStyle, m.name).toBe("solid");
  expect(f.outlineWidth, m.name).toBe(2);
  // Outside the border, with a gap.
  expect(f.outlineOffset, m.name).toBeGreaterThanOrEqual(1);
  // One ring: the input inside does not draw its own.
  expect(f.inputOutline, m.name).toBe("none");
  f.outlineColor.forEach((c, i) =>
    expect(Math.abs(c - m.focusColor[i]!), m.name).toBeLessThanOrEqual(3),
  );
  expect(f.ringClipped, `${m.name}: ${f.clips.join(" | ")}`).toBe(false);
}

test.describe("Keyboard focus on a numeric field (ch32)", () => {
  test("DL-S-keyboard-focus — Tab puts a 2 px ring with a gap round the whole field, unclipped, in the focus colour; Tab and Shift+Tab walk the bar's fields left to right and back the same way; a panel's field below the fold is scrolled fully into view, covered by nothing", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await openShell(page, { doc: true });
    await select(page, [SHELL.frame]);
    const barFields = page.locator('[data-numeric-field="bar"] input');
    await expect(barFields.first()).toBeVisible();

    // The bar: its fields in visual order.
    const barNames = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-numeric-field="bar"]')]
        .filter((f) => f.getBoundingClientRect().width > 0)
        .sort(
          (a, b) =>
            a.getBoundingClientRect().left - b.getBoundingClientRect().left,
        )
        .map((f) => f.querySelector("input")!.getAttribute("aria-label")!),
    );
    expect(barNames.length).toBeGreaterThanOrEqual(4);

    // Forward from the first: every stop is recorded; each field reached
    // shows the ring.
    await page
      .getByRole("spinbutton", { name: barNames[0]!, exact: true })
      .first()
      .focus();
    const forward: string[] = [];
    let m = await measure(page);
    expectRing(m);
    forward.push(m.name);
    const seenFields = [m.name];
    let lastX = m.field!.x;
    for (let i = 0; i < 40 && seenFields.length < barNames.length; i++) {
      await page.keyboard.press("Tab");
      m = await measure(page);
      forward.push(m.name);
      if (m.field?.variant === "bar") {
        expectRing(m);
        // Left to right.
        expect(m.field.x, m.name).toBeGreaterThan(lastX);
        lastX = m.field.x;
        seenFields.push(m.name);
      }
    }
    expect(seenFields).toEqual(barNames);

    // Back the same way, stop for stop.
    const backward: string[] = [m.name];
    for (let i = forward.length - 1; i > 0; i--) {
      await page.keyboard.press("Shift+Tab");
      m = await measure(page);
      backward.push(m.name);
      if (m.field) expectRing(m);
    }
    expect(backward).toEqual([...forward].reverse());

    // A panel: from its first numeric field, Tab down past the fold. Every
    // field the focus reaches is fully in view and covered by nothing.
    await openPanel(page, "paged.properties");
    const panel = panels.contentById(page, "paged.properties");
    await panel.locator('[data-numeric-field="panel"] input').first().focus();
    m = await measure(page);
    expectRing(m);
    const below = await panel
      .locator('[data-numeric-field="panel"]')
      .first()
      .evaluate((first) => {
        let sc: HTMLElement | null = first.parentElement;
        while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY))
          sc = sc.parentElement;
        const bottom = sc!.getBoundingClientRect().bottom;
        return [
          ...sc!.querySelectorAll<HTMLElement>("[data-numeric-field]"),
        ].filter((f) => f.getBoundingClientRect().top > bottom).length;
      });
    expect(below).toBeGreaterThan(0);
    let reachedBelow = 0;
    const down: string[] = [m.name];
    for (let i = 0; i < 80 && reachedBelow < 3; i++) {
      await page.keyboard.press("Tab");
      m = await measure(page);
      down.push(m.name);
      if (m.field?.variant !== "panel") continue;
      expectRing(m);
      expect(m.field.fullyInView, m.name).toBe(true);
      expect(m.field.uncovered, m.name).toBe(true);
      reachedBelow += 1;
    }
    expect(reachedBelow).toBeGreaterThan(0);
    // And back up: the same stops, each field again fully in view.
    for (let i = down.length - 2; i >= 0; i--) {
      await page.keyboard.press("Shift+Tab");
      m = await measure(page);
      expect(m.name).toBe(down[i]);
      if (m.field?.variant !== "panel") continue;
      expect(m.field.fullyInView, m.name).toBe(true);
      expect(m.field.uncovered, m.name).toBe(true);
    }

    // High contrast: a 3 px ring with a band of the surface, still whole
    // in the bar.
    await page.evaluate(() =>
      document
        .querySelector("[data-paged-editor]")!
        .setAttribute("data-contrast", "more"),
    );
    await page
      .getByRole("spinbutton", { name: barNames[1]!, exact: true })
      .first()
      .focus();
    m = await measure(page);
    expect(m.field!.outlineWidth).toBe(3);
    expect(m.field!.outlineOffset).toBeGreaterThanOrEqual(2);
    expect(m.field!.boxShadow).not.toBe("none");
    expect(m.field!.inputOutline).toBe("none");
    expect(m.field!.ringClipped, m.field!.clips.join(" | ")).toBe(false);
  });
});
