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

// The control bar's allocator (editor ADR 1254; brief chapter 05, "How to
// keep an advanced bar predictable"; studies 07.05, 07.06, 09.75). PURE:
// given the width the bar measured, the entries of the active context in
// their order and what each needs, it says what the bar shows, in which
// form, and what goes to More. No DOM, no clock, no store: the same input
// gives the same bar, which is what makes it predictable and testable.
//
// The bar reads:
//
//   [target chip] [warnings] [entry] [entry] … [More · n] [Customize]
//
// The target chip, the warning slot and Customize are fixed: they never
// leave (the caller passes their width as `fixed`). Every entry is a
// labelled group or a user pin, and has up to three forms:
//
//   full     every control of the group
//   compact  its optional parts (`compact.hides`, a sample, a second field)
//            in More, the rest on the bar
//   label    its label over a one-line summary that opens the group
//            (`collapse: "label"`: a primary measurement, alignment)
//
// When the entries do not fit, the allocator gives way in a fixed order,
// one entry at a time, lowest rank first, until they fit:
//
//   1. compact: optional parts go to More;
//   2. collapse: a "label" entry shrinks to its label, a "more" entry goes
//      to More whole (complete groups, never half a group);
//   3. a label entry goes to More whole;
//      What that freed is given back, the highest rank first: a group
//      from More whole, then the full forms;
//   4. what still does not fit overflows (only "never" entries are left,
//      and the active one): `overflow` is set and the bar scrolls.
//
// Rank: when the user ordered this context's bar (Customize), the order
// decides, the last entry going first ("explicit order determines what
// stays visible", 07.06). Otherwise the host's priorities decide, lowest
// first, and the user's pins outrank every unpinned group ("add intentional
// user pins for this context", ch05). In both, the entry being edited goes
// last of all ("reserve space for the active field"), and when it does go
// its field and draft move into More with it (07.05). Priority 0 means
// offered, not placed: such an entry starts in More unless pinned.
//
// More lists what it holds in the bar's own order (whole entries and the
// optional parts of compact ones), with a count of the controls in it.
//
// Frozen: while a pointer is down, a value is being typed or a picker is
// open the bar does not rearrange. Given `freeze` and the layout it last
// drew, the allocator returns that layout again as long as every entry it
// placed is still offered and it still fits: a wider window does not
// reflow it, a narrower one it no longer fits does (the entry being
// edited going last).

/** How an entry gives way. */
export type BarCollapse = "more" | "label" | "never";

/** One entry of the bar: a labelled group or a user pin. Widths in px,
 *  each with the entry's label row over its fields. */
export interface BarEntry {
  id: string;
  /** Width with every control shown. */
  full: number;
  /** Width with `hides` gone (absent: no compact form). */
  compact?: number;
  /** The controls the compact form moves to More. */
  hides?: readonly string[];
  /** Width as its label and a summary (`collapse: "label"`). */
  label?: number;
  /** The controls of the entry, in order (More lists them). */
  controls: readonly string[];
  /** 0–100, higher stays longer; 0 = offered, not placed. Default 50. */
  priority?: number;
  /** Default "more". */
  collapse?: BarCollapse;
  /** A user pin. */
  pinned?: boolean;
}

/** The input of one allocation. */
export interface BarLayoutInput {
  /** The width the bar measured, px. */
  width: number;
  /** The entries of the active context, in the bar's order. */
  entries: readonly BarEntry[];
  /** The fixed items' width (target chip, warnings, Customize, with their
   *  gaps). */
  fixed: number;
  /** The More button's width, reserved only when something is in More. */
  more: number;
  /** The gap between items. Default 8. */
  gap?: number;
  /** The user ordered this context's bar: the order ranks the entries. */
  ordered?: boolean;
  /** The entry holding the focused field or open picker, if any. */
  active?: string | null;
  /** Hold the previous layout (pointer down, typing, a picker open). */
  freeze?: boolean;
  /** The layout drawn last, for `freeze`. */
  previous?: BarLayout | null;
}

/** An entry's form on the bar. */
export type BarMode = "full" | "compact" | "label";

/** What the bar shows. */
export interface BarLayout {
  /** The entries on the bar, in its order, with their form. */
  shown: ReadonlyArray<{ id: string; mode: BarMode }>;
  /** What More holds, in the bar's order: whole entries, and the optional
   *  parts of compact ones. */
  more: ReadonlyArray<{
    id: string;
    controls: readonly string[];
    whole: boolean;
  }>;
  /** The controls in More. */
  moreCount: number;
  /** The width taken, px (fixed items, entries, gaps and More). */
  used: number;
  /** Nothing else can give way and it still does not fit. */
  overflow: boolean;
  /** This is the previous layout, held. */
  frozen: boolean;
}

type State = BarMode | "more";

const widthOf = (e: BarEntry, s: State): number =>
  s === "full"
    ? e.full
    : s === "compact"
      ? (e.compact ?? e.full)
      : s === "label"
        ? (e.label ?? e.full)
        : 0;

/** The width a set of states takes. */
function usedBy(
  input: BarLayoutInput,
  states: ReadonlyMap<string, State>,
): number {
  const gap = input.gap ?? 8;
  let used = input.fixed;
  let anyMore = false;
  for (const e of input.entries) {
    const s = states.get(e.id)!;
    if (s === "more") {
      anyMore = true;
      continue;
    }
    if (s === "compact" && (e.hides?.length ?? 0) > 0) anyMore = true;
    used += gap + widthOf(e, s);
  }
  if (anyMore) used += gap + input.more;
  return used;
}

/** The order entries give way in: the first gives way first. */
function yieldOrder(input: BarLayoutInput): BarEntry[] {
  const position = new Map(input.entries.map((e, i) => [e.id, i]));
  const tier = (e: BarEntry) =>
    e.id === input.active ? 2 : !input.ordered && e.pinned ? 1 : 0;
  return [...input.entries].sort((a, b) => {
    const t = tier(a) - tier(b);
    if (t !== 0) return t;
    if (!input.ordered && tier(a) === 0) {
      const p = (a.priority ?? 50) - (b.priority ?? 50);
      if (p !== 0) return p;
    }
    // Equal rank, or an explicit order: the later entry gives way first.
    return position.get(b.id)! - position.get(a.id)!;
  });
}

function layoutOf(
  input: BarLayoutInput,
  states: ReadonlyMap<string, State>,
  frozen: boolean,
): BarLayout {
  const shown: Array<{ id: string; mode: BarMode }> = [];
  const more: Array<{
    id: string;
    controls: readonly string[];
    whole: boolean;
  }> = [];
  for (const e of input.entries) {
    const s = states.get(e.id)!;
    if (s === "more") {
      more.push({ id: e.id, controls: e.controls, whole: true });
      continue;
    }
    shown.push({ id: e.id, mode: s });
    if (s === "compact" && (e.hides?.length ?? 0) > 0)
      more.push({ id: e.id, controls: e.hides!, whole: false });
  }
  const used = usedBy(input, states);
  return {
    shown,
    more,
    moreCount: more.reduce((n, m) => n + m.controls.length, 0),
    used,
    overflow: used > input.width,
    frozen,
  };
}

/** The held layout, when it can be held: every entry it placed is still
 *  offered. */
function held(input: BarLayoutInput): BarLayout | null {
  const prev = input.previous;
  if (!input.freeze || !prev) return null;
  const ids = new Set(input.entries.map((e) => e.id));
  const placed = [
    ...prev.shown.map((s) => s.id),
    ...prev.more.map((m) => m.id),
  ];
  if (!placed.every((id) => ids.has(id))) return null;
  if (input.entries.some((e) => !placed.includes(e.id))) return null;
  // A window narrowed past it gives way after all: the active entry goes
  // last, and its field and draft move into More with it (07.05).
  if (prev.used > input.width) return null;
  return { ...prev, frozen: true };
}

/** Offered in More, not placed, until the user pins it. */
const offeredOnly = (e: BarEntry) => (e.priority ?? 50) <= 0 && !e.pinned;

/** Allocate the bar. */
export function allocateBar(input: BarLayoutInput): BarLayout {
  const hold = held(input);
  if (hold) return hold;

  const states = new Map<string, State>();
  for (const e of input.entries)
    states.set(e.id, offeredOnly(e) ? "more" : "full");
  const fits = () => usedBy(input, states) <= input.width;
  if (fits()) return layoutOf(input, states, false);

  const order = yieldOrder(input);
  // 1. compact: optional parts go to More.
  for (const e of order) {
    if (fits()) break;
    if (states.get(e.id) === "full" && e.compact !== undefined)
      states.set(e.id, "compact");
  }
  // 2. collapse: a label entry to its label, a more entry to More.
  for (const e of order) {
    if (fits()) break;
    const s = states.get(e.id)!;
    if (s === "more" || s === "label") continue;
    const c = e.collapse ?? "more";
    if (c === "label" && e.label !== undefined) states.set(e.id, "label");
    else if (c !== "never") states.set(e.id, "more");
  }
  // 3. a label entry goes to More whole.
  for (const e of order) {
    if (fits()) break;
    if (states.get(e.id) === "label") states.set(e.id, "more");
  }
  // What the steps freed goes to the highest rank first. A whole group
  // back from More, in the widest form that fits, before a lower one gets
  // its full form back; the first that fits in none ends it, so that none
  // returns over one ranked above it.
  const highest = [...order].reverse();
  for (const e of highest) {
    if (states.get(e.id) !== "more" || offeredOnly(e)) continue;
    const forms: State[] = ["full"];
    if (e.compact !== undefined) forms.push("compact");
    if (e.collapse === "label" && e.label !== undefined) forms.push("label");
    const back = forms.some((s) => {
      states.set(e.id, s);
      return fits();
    });
    if (back) continue;
    states.set(e.id, "more");
    break;
  }
  for (const e of highest) {
    const s = states.get(e.id)!;
    if (s !== "compact" && s !== "label") continue;
    states.set(e.id, "full");
    if (!fits()) states.set(e.id, s);
  }
  return layoutOf(input, states, false);
}

/** Whether the bar must hold its arrangement: a pointer is down, a value
 *  is being typed or a picker is open. */
export function barFrozen(state: {
  pointerDown: boolean;
  typing: boolean;
  pickerOpen: boolean;
}): boolean {
  return state.pointerDown || state.typing || state.pickerOpen;
}
