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

// What a panel looks like, measured in the browser (editor ADR 1251): the
// size of each text, the style of each heading, the height of each control.
// `panel-look.spec.ts` opens every panel and holds them to the one rule;
// with PANEL_LOOK_OUT set it also writes a picture and the numbers of each.

import type { Page } from "@playwright/test";

/** One text size, heading or control outside the rule, with where it is. */
export interface LookFinding {
  rule: "text" | "heading" | "control" | "inset";
  /** "11px", "13px 400 uppercase", "24px field", "4px at the end". */
  found: string;
  /** The text or name of the first element it was found on. */
  sample: string;
  count: number;
}

export interface PanelLook {
  /** Text sizes in the panel, by how many elements show them. */
  sizes: Record<string, number>;
  headings: Record<string, number>;
  controls: Record<string, number>;
  findings: LookFinding[];
}

/** Measure the panel shown as `id` in a dock; null when it is not shown. */
export function measurePanel(
  page: Page,
  id: string,
): Promise<PanelLook | null> {
  return page.evaluate((panelId) => {
    const root = document.querySelector<HTMLElement>(
      `[data-dl-id="${CSS.escape(panelId)}"][data-dl-content]`,
    );
    if (!root) return null;
    // Content the document or a drawing owns: a font's sample, a chart, a
    // sheet's cells, a page's miniature.
    const CONTENT = "svg, canvas, [data-look-content]";
    // Where the small size is right: a count, a badge, a shortcut's keys.
    const BADGE =
      "kbd, [data-badge], [data-row-badge], .pg-style-detail, [data-powered-by-claude]";
    // What stands at the panel's inset; a row of a list may reach the edge.
    const INSET = ".pg-outline-button, .pg-switch, .pg-segments";
    const box = root.getBoundingClientRect();
    const HEADING =
      'h1, h2, h3, h4, h5, h6, [role="heading"], .pg-section-title, .pg-panel-heading';
    const shown = (el: Element) =>
      (
        el as HTMLElement & {
          checkVisibility: (o?: object) => boolean;
        }
      ).checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      el.getBoundingClientRect().width > 1 &&
      el.getBoundingClientRect().height > 1;
    const words = (el: Element) =>
      (
        el.getAttribute("aria-label") ||
        el.textContent ||
        [
          el.tagName.toLowerCase(),
          ...el.getAttributeNames().filter((n) => n.startsWith("data-")),
          el.id && `#${el.id}`,
        ].join(" ")
      )
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 40);
    const tally = (into: Record<string, number>, key: string) => {
      into[key] = (into[key] ?? 0) + 1;
    };
    const sizes: Record<string, number> = {};
    const headings: Record<string, number> = {};
    const controls: Record<string, number> = {};
    const found = new Map<string, LookFinding>();
    const find = (rule: LookFinding["rule"], what: string, el: Element) => {
      const key = `${rule} ${what}`;
      const at = found.get(key);
      if (at) at.count++;
      else found.set(key, { rule, found: what, sample: words(el), count: 1 });
    };
    for (const el of root.querySelectorAll<HTMLElement>("*")) {
      if (el.closest(CONTENT)) continue;
      const field = el.matches("input, select, textarea");
      const text =
        field ||
        [...el.childNodes].some(
          (n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "",
        );
      const control = field || el.matches("button");
      if ((!text && !control && !el.matches(INSET)) || !shown(el)) continue;
      const css = getComputedStyle(el);
      if (
        text &&
        !(
          field &&
          el.matches(
            '[type="checkbox"], [type="radio"], [type="range"], [type="color"]',
          )
        )
      ) {
        const px = Math.round(parseFloat(css.fontSize) * 10) / 10;
        tally(sizes, `${px}`);
        const heading = el.closest(HEADING);
        const small = px === 12 && el.closest(BADGE) !== null;
        if (px !== 14 && px !== 13 && !small) find("text", `${px}px`, el);
        if (heading) {
          const spaced =
            css.letterSpacing !== "normal" &&
            parseFloat(css.letterSpacing) > 0.3;
          const style = [
            `${px}px`,
            css.fontWeight,
            css.textTransform === "uppercase" ? "uppercase" : "",
            spaced ? "spaced" : "",
          ]
            .filter(Boolean)
            .join(" ");
          tally(headings, style);
          if (
            px !== 14 ||
            Number(css.fontWeight) < 600 ||
            css.textTransform === "uppercase" ||
            spaced
          )
            find("heading", style, el);
        } else if (css.textTransform === "uppercase") {
          find("text", `${px}px uppercase`, el);
        }
      }
      if (
        control &&
        !el.matches(
          '[type="checkbox"], [type="radio"], [type="range"], [type="color"], textarea, [role="switch"]',
        )
      ) {
        // A number's frame is its field.
        const outer = el.closest("[data-numeric-field]") ?? el;
        const h = Math.round(outer.getBoundingClientRect().height);
        const kind = field ? "field" : "button";
        tally(controls, `${h} ${kind}`);
        // A field has the one height; a button is large enough to hit. A
        // link inside a sentence is as high as its line.
        if (field ? h !== 32 : h < 24 && css.textDecorationLine !== "underline")
          find("control", `${h}px ${kind}`, el);
      }
      if (field || el.matches(INSET)) {
        const at = el.getBoundingClientRect();
        const start = Math.round(at.left - box.left);
        const end = Math.round(box.right - at.right);
        if (start < 8) find("inset", `${start}px at the start`, el);
        if (end < 8) find("inset", `${end}px at the end`, el);
      }
    }
    return { sizes, headings, controls, findings: [...found.values()] };
  }, id);
}
