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

// What a window may not do to the Direct Layout shell (the brief's §04 and
// §06): put a control out of reach or under another, leave one without a
// name, or cut words with no way to read them whole. `audit` reads that off
// the page as laid out, and answers lists that are empty when all is well;
// a line names the region, the control and what is in its way.
//
// `auditIn` is self-contained: it runs in the page.

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";

import { srgbToLinear } from "@paged-media/helpers";

export interface Audit {
  /** Cut off by its region or the window, with no scrolling to it. */
  outOfReach: string[];
  /** Another element takes the press at the control's centre. */
  covered: string[];
  /** No accessible name. */
  nameless: string[];
  /** Words cut, with no tooltip that has them whole (a name that only a
   *  screen reader hears does not count). */
  cut: string[];
  /** Controls of the shell (not of a panel) smaller than `target` px. */
  small: string[];
  /** A field's boundary under 3:1. */
  faint: string[];
}

type Rgba = readonly [number, number, number, number];
/** A field's boundary as drawn: its edge, its fill and what is behind it,
 *  opaque, 0..255. */
interface Edge {
  field: string;
  under: Rgba;
  edge: Rgba;
  fill: Rgba;
}

function auditIn(
  root: HTMLElement,
  target: number,
): Omit<Audit, "faint"> & { edges: Edge[] } {
  const edges: Edge[] = [];
  const out: Omit<Audit, "faint"> = {
    outOfReach: [],
    covered: [],
    nameless: [],
    cut: [],
    small: [],
  };
  const drawn = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (
      r.width > 1 &&
      r.height > 1 &&
      el.checkVisibility({ visibilityProperty: true }) &&
      el.closest("[aria-hidden=true], [inert]") === null
    );
  };
  const place = (el: Element) => {
    const panel = el.closest("[data-dl-content]");
    if (panel) return `panel ${panel.getAttribute("data-dl-id")}`;
    const region = el.closest("[data-dl-region]");
    return region?.getAttribute("data-dl-region") ?? "editor";
  };
  const words = (el: Element) =>
    (
      el.getAttribute("aria-label") ||
      (el as HTMLInputElement).labels?.[0]?.textContent ||
      el.textContent ||
      el.getAttribute("title") ||
      el.getAttribute("placeholder") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
  const line = (el: Element, more = "") => {
    const r = el.getBoundingClientRect();
    return `${place(el)}: ${words(el) || `<${el.tagName.toLowerCase()}>`} (${Math.round(r.width)} × ${Math.round(r.height)} at ${Math.round(r.left)}, ${Math.round(r.top)})${more}`;
  };
  const scrolls = (el: Element, axis: "X" | "Y") => {
    const overflow = getComputedStyle(el)[`overflow${axis}`];
    return (
      /auto|scroll/.test(overflow) &&
      (axis === "X"
        ? el.scrollWidth > el.clientWidth + 1
        : el.scrollHeight > el.clientHeight + 1)
    );
  };

  const controls = root.querySelectorAll<HTMLElement>(
    "button, a[href], input:not([type=hidden]):not([type=file]), select, textarea," +
      " [role=button], [role=tab], [role=menuitem], [role=slider], [role=combobox]," +
      ' [role=spinbutton], [role=option], [role=treeitem], [tabindex]:not([tabindex="-1"])',
  );
  for (const el of controls) {
    // The hidden field that takes the canvas's typing is no target.
    if (!drawn(el) || el.matches('[data-canvas-surface="text"]')) continue;
    const r = el.getBoundingClientRect();
    const at = [r.left + r.width / 2, r.top + r.height / 2] as const;
    // What each ancestor leaves of the control, from the inside out. One
    // that scrolls can bring it into its own box, and from there on that
    // box is what has to be in view; one that only clips cannot.
    const now = { X: at[0], Y: at[1] };
    let reach = true;
    let inView = true;
    for (
      let a = el.parentElement;
      a && a !== document.body;
      a = a.parentElement
    ) {
      const style = getComputedStyle(a);
      const b = a.getBoundingClientRect();
      for (const axis of ["X", "Y"] as const) {
        if (style[`overflow${axis}`] === "visible") continue;
        const [from, to] = axis === "X" ? [b.left, b.right] : [b.top, b.bottom];
        const inside = now[axis] >= from && now[axis] <= to;
        if (!inside) inView = false;
        if (scrolls(a, axis))
          now[axis] = Math.min(to, Math.max(from, now[axis]));
        else if (!inside) reach = false;
      }
    }
    if (now.X < 0 || now.Y < 0 || now.X > innerWidth || now.Y > innerHeight)
      reach = false;
    if (!reach) out.outOfReach.push(line(el));
    else if (inView) {
      const hit = document.elementFromPoint(at[0], at[1]);
      if (
        hit &&
        !el.contains(hit) &&
        !hit.contains(el) &&
        !(el as HTMLInputElement).labels?.[0]?.contains(hit) &&
        getComputedStyle(el).pointerEvents !== "none"
      )
        out.covered.push(line(el, `, under ${line(hit)}`));
    }
    const named =
      el.getAttribute("aria-label") ||
      el
        .getAttribute("aria-labelledby")
        ?.split(/\s+/)
        .some((id) => document.getElementById(id)?.textContent?.trim()) ||
      el.textContent?.trim() ||
      el.getAttribute("title") ||
      el.getAttribute("placeholder") ||
      (el as HTMLInputElement).labels?.length;
    if (!named) out.nameless.push(line(el));
    if (
      !el.closest("[data-dl-content]") &&
      el.closest("[data-dl-region]") &&
      // A separator is grabbed along its length.
      el.getAttribute("role") !== "separator" &&
      (r.width < target - 0.5 || r.height < target - 0.5)
    )
      out.small.push(line(el));
  }

  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    if (
      ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue!.trim())
    )
      continue;
    if (!drawn(el)) continue;
    const style = getComputedStyle(el);
    if (style.overflowX === "visible" || scrolls(el, "X")) continue;
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const text = el.textContent!.replace(/\s+/g, " ").trim();
    let whole = false;
    for (
      let a: Element | null = el;
      a && a !== root && !whole;
      a = a.parentElement
    )
      whole =
        a
          .getAttribute("title")
          ?.replace(/\s+/g, " ")
          .includes(text.slice(0, 40)) ?? false;
    if (!whole)
      out.cut.push(line(el, `, ${el.clientWidth} of ${el.scrollWidth} px`));
  }

  // WCAG 1.4.11 and §04's essential boundaries — a field shows by its box,
  // which is 3:1 against what is behind it (a button shows by its words or
  // its icon, which axe's contrast rule reads).
  const paint = document.createElement("canvas").getContext("2d", {
    willReadFrequently: true,
  })!;
  const rgba = (color: string): Rgba => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!, a! / 255];
  };
  const over = (top: Rgba, under: Rgba): Rgba => [
    top[0] * top[3] + under[0] * (1 - top[3]),
    top[1] * top[3] + under[1] * (1 - top[3]),
    top[2] * top[3] + under[2] * (1 - top[3]),
    1,
  ];
  const behind = (el: Element | null): Rgba => {
    if (!el) return [255, 255, 255, 1];
    const own = rgba(getComputedStyle(el).backgroundColor);
    return own[3] === 1 ? own : over(own, behind(el.parentElement));
  };
  for (const el of root.querySelectorAll<HTMLElement>(
    "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), select, textarea",
  )) {
    if (
      !drawn(el) ||
      el.matches(":disabled, [aria-disabled=true], [aria-readonly=true]")
    )
      continue;
    // A field's box is its own border or that of the wrapper it fills.
    const box =
      parseFloat(getComputedStyle(el).borderBottomWidth) > 0
        ? el
        : el.closest<HTMLElement>("[data-numeric-field], [data-zoom-control]");
    if (!box) continue;
    const style = getComputedStyle(box);
    if (!(parseFloat(style.borderBottomWidth) > 0)) continue;
    const under = behind(box.parentElement);
    const edge = rgba(style.borderBottomColor);
    if (edge[3] === 0) continue;
    edges.push({
      field: line(el),
      under,
      edge: over(edge, under),
      fill: behind(box),
    });
  }
  return { ...out, edges };
}

/** The audit of `root` (the editor's element); `target`: the smallest side
 *  a control of the shell may have, px. */
export async function audit(root: Locator, target = 24): Promise<Audit> {
  const { edges, ...found } = await root.evaluate(auditIn, target);
  const faint = edges.flatMap(({ field, under, edge, fill }) => {
    // A filled control shows by its fill.
    const best = Math.max(contrast(edge, under), contrast(fill, under));
    return best < 3 ? [`${field}, ${best.toFixed(2)}:1`] : [];
  });
  return { ...found, faint };
}

/** WCAG's contrast ratio. */
function contrast(a: Rgba, b: Rgba): number {
  const light = (c: Rgba) =>
    0.2126 * srgbToLinear(c[0] / 255) +
    0.7152 * srgbToLinear(c[1] / 255) +
    0.0722 * srgbToLinear(c[2] / 255);
  const [lo, hi] = [light(a), light(b)].sort((x, y) => x - y);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** What the audit still finds and why it stands. Take a line out with its
 *  defect; what is not listed fails the spec that found it. */
const OPEN: ReadonlyArray<{ found: RegExp; why: string }> = [
  {
    found: /^aria-prohibited-attr: .*document-tabs/,
    why: "the document row's strip has a label and no role",
  },
  {
    found: /^document-row: .* \(7 × 7 /,
    why: "the document row's save mark takes the focus at 7 px",
  },
  {
    found: /^bar: \S+ \(\d+ × 18 /,
    why: "the bar's Frame and Text switch is 18 px high",
  },
  {
    found: /^canvas: Document canvas .*, under editor: Import/,
    why: "the report of the open, over the middle of a canvas 177 px high until it is dismissed",
  },
  {
    found: /^tool-rail: .* \((14|20|30) × (14|20|22) /,
    why: "the wells at the rail's foot, as in the first shell: what they do is also in the bar, the Swatches panel and the View menu at full size",
  },
  {
    found: /^nested-interactive: div\[aria-label/,
    why: "a Swatches row is an option with its details button in it, as in the first shell",
  },
];

/** The findings that no line of `OPEN` explains. */
export const unexpected = (found: readonly string[]): string[] =>
  found.filter((line) => !OPEN.some((open) => open.found.test(line)));

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** axe's WCAG 2.2 A and AA findings in the editor (names, roles, text
 *  contrast, target size with its spacing), as `uxi-accessibility.spec.ts`
 *  reads them of the first shell. `forced`: the system's colours are on
 *  show, so their contrast is not the editor's. */
export async function axe(page: Page, forced = false): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .include("[data-paged-editor]")
    .exclude("canvas")
    .disableRules(forced ? ["color-contrast"] : [])
    .analyze();
  return violations.flatMap((v) =>
    v.nodes
      // A list row's words are its name, count and kind in one string for
      // axe; its accessible name has the name first, then says what they are.
      .filter(
        (n) =>
          v.id !== "label-content-name-mismatch" ||
          !/role="(treeitem|option)"/.test(n.html),
      )
      .map((n) => `${v.id}: ${n.target.join(" ")}`),
  );
}
