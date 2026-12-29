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

// Two buttons whose state or name a sighted user reads off the glyph or
// the colour, and assistive tech used to get nothing for:
//
//   · `IconButton`: a button that shows a glyph (✕, ⧉, an icon). Its
//     name is `label`, in words, as `aria-label` (and the tooltip); the
//     glyph is hidden from the accessibility tree. A `title` alone names
//     nothing (accessible-name computation skips it when there is text).
//     A button that cannot act yet says why (`unavailable`: the missing
//     prerequisite, Direct Layout §32 Temporarily disabled): it stays a
//     tab stop, `aria-disabled`, its reason its description, so the reason
//     is read from the keyboard, never only from a hover tooltip; a press
//     runs nothing.
//   · `Segment`: one segment of a toggle group or a filter row. It says
//     whether it is on with `aria-pressed`, beside the `data-active` the
//     panels style and test by.
//   · `Tab`: one tab of a `role="tablist"` row: `role="tab"` and
//     `aria-selected`; inside a `TabList` (`./tabs`) a tab stop only
//     while selected (roving focus, DL-11.10).
//   · `ChoiceGroup` / `ChoiceRow`: a list of rows the user picks ONE of
//     (an output, a target) where a row also holds its own controls (an
//     Export… button), so the row cannot be a button: a `radiogroup` of
//     `radio` rows with `aria-checked`, a tab stop each, Enter or Space
//     to choose, the arrows to move (R22, editor ADR 255).

import * as React from "react";

import { TabListContext } from "./tabs";

export type IconButtonProps = {
  /** The button's name, in words ("Delete swatch"). */
  label: string;
  /** The glyph. */
  children: React.ReactNode;
  /** Why it cannot act now, in words ("Pick the pages to delete first."):
   *  it stays focusable, `aria-disabled`, with the reason as its
   *  description; a press runs nothing. Null or absent: it acts. */
  unavailable?: string | null;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label">;

/** A button that shows a glyph and is named in words. */
export function IconButton(props: IconButtonProps): React.ReactElement {
  const { label, children, title, type, unavailable, onClick, ...rest } = props;
  const whyId = React.useId();
  const off = unavailable != null && unavailable !== "";
  const described = [rest["aria-describedby"], off ? whyId : undefined]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <button
        type={type ?? "button"}
        {...rest}
        aria-label={label}
        title={title ?? (off ? `${label}: ${unavailable}` : label)}
        aria-disabled={off ? true : rest["aria-disabled"]}
        aria-describedby={described === "" ? undefined : described}
        data-unavailable={off ? "" : undefined}
        onClick={off ? (e) => e.preventDefault() : onClick}
      >
        <span aria-hidden="true">{children}</span>
      </button>
      {/* Beside the button, not in it: its text stays the glyph. */}
      {off ? (
        <span id={whyId} hidden data-unavailable-reason="">
          {unavailable}
        </span>
      ) : null}
    </>
  );
}

export type SegmentProps = {
  /** Whether this segment is the one that is on. */
  pressed: boolean;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-pressed">;

/** Set by `Segments`: the group draws its segments. */
const SegmentsContext = React.createContext(false);

export type SegmentsProps = {
  /** What is chosen, in words ("Fill rule"); absent where the row's label
   *  names the group. */
  label?: string;
  /** `choice` (default): one value of a property, joined segments.
   *  `views`: what a list shows (Used, Substituted), the look of tabs. */
  look?: "choice" | "views";
} & Omit<React.HTMLAttributes<HTMLDivElement>, "role" | "aria-label">;

/** A row of `Segment`s in the one look (the shell's `.pg-segments` and
 *  `.pg-switch`, editor ADR 1251). */
export function Segments(props: SegmentsProps): React.ReactElement {
  const { label, look = "choice", className, ...rest } = props;
  return (
    <SegmentsContext value={true}>
      <div
        {...rest}
        role="group"
        aria-label={label}
        className={[look === "views" ? "pg-switch" : "pg-segments", className]
          .filter(Boolean)
          .join(" ")}
      />
    </SegmentsContext>
  );
}

/** The mark of the segment that is on, beside whatever tint a panel gives
 *  it (Direct Layout 11.09): a bar along its foot, in the caption's own
 *  colour. A shape, not a hue, so the pressed segment still reads in
 *  grayscale and to a colour-blind eye; it is not the focus ring (an
 *  outline around the segment, shown only to the keyboard), so focus and
 *  the pressed state never look alike. It takes no room: switching
 *  segments moves no caption. In forced colours the shell paints the
 *  pressed segment in the system's Highlight pair instead
 *  (`[data-kit-segment]`, globals.css), where shadows are not drawn. */
export const SEGMENT_PRESSED_MARK = "inset 0 -2px 0 0 currentColor";

/** One segment of a toggle group: `aria-pressed` and `data-active`
 *  ("true" / "false") follow `pressed`, and the segment that is on wears
 *  the pressed mark ({@link SEGMENT_PRESSED_MARK}) unless the caller or
 *  its `Segments` group draws its own. */
export function Segment(props: SegmentProps): React.ReactElement {
  const { pressed, type, style, ...rest } = props;
  const grouped = React.useContext(SegmentsContext);
  return (
    <button
      type={type ?? "button"}
      {...rest}
      style={
        pressed && !grouped
          ? { boxShadow: SEGMENT_PRESSED_MARK, ...style }
          : style
      }
      aria-pressed={pressed}
      data-active={pressed ? "true" : "false"}
      data-kit-segment=""
    />
  );
}

export type TabProps = {
  /** Whether this tab is the selected one. */
  selected: boolean;
} & Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "role" | "aria-selected"
>;

/** One tab of a `role="tablist"` row: `role="tab"`, `aria-selected` and
 *  `data-active` follow `selected`. In a `TabList` only the selected tab
 *  is a tab stop; the row's arrow keys reach the others. */
export function Tab(props: TabProps): React.ReactElement {
  const { selected, type, tabIndex, ...rest } = props;
  const roving = React.useContext(TabListContext);
  return (
    <button
      type={type ?? "button"}
      {...rest}
      tabIndex={tabIndex ?? (roving ? (selected ? 0 : -1) : undefined)}
      role="tab"
      aria-selected={selected}
      data-active={selected ? "true" : "false"}
    />
  );
}

export type ChoiceGroupProps = {
  /** The group's name, in words ("Outputs"). */
  label: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "role" | "aria-label">;

/** The `radiogroup` around a set of `ChoiceRow`s. */
export function ChoiceGroup(props: ChoiceGroupProps): React.ReactElement {
  const { label, ...rest } = props;
  return <div {...rest} role="radiogroup" aria-label={label} />;
}

export type ChoiceRowProps = {
  /** Whether this row is the chosen one. */
  checked: boolean;
  /** Choose this row (a click, Enter or Space). */
  onChoose: () => void;
  /** Whether the row shows a radio mark in front: for rows of text, where
   *  nothing else says which one is chosen. */
  mark?: boolean;
} & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "role" | "aria-checked" | "onClick"
>;

/** The controls of a row that act on their own (an Export… button, a
 *  link, a field), never a choice of the row they sit in. */
const NESTED_CONTROL =
  "button, a[href], input, select, textarea, summary, [role='button'], " +
  "[role='link'], [role='menuitem'], [role='checkbox'], [role='switch']";

/** Whether a click on `target` landed on a control inside `row`. */
function onNestedControl(target: EventTarget, row: Element): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(NESTED_CONTROL);
  return hit !== null && hit !== row && row.contains(hit);
}

/** One row of a `ChoiceGroup`: `role="radio"`, `aria-checked`, a tab
 *  stop, Enter / Space to choose and ArrowUp / ArrowDown to the next row
 *  (focus only: the arrows never choose). A key pressed, or a click, on a
 *  control inside the row stays that control's. */
export function ChoiceRow(props: ChoiceRowProps): React.ReactElement {
  const { checked, onChoose, mark, onKeyDown, tabIndex, ...rest } = props;
  return (
    <div
      data-choice-mark={mark ? "" : undefined}
      {...rest}
      role="radio"
      aria-checked={checked}
      tabIndex={tabIndex ?? 0}
      onClick={(e) => {
        if (onNestedControl(e.target, e.currentTarget)) return;
        onChoose();
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onChoose();
          return;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const group = e.currentTarget.closest('[role="radiogroup"]');
        if (!group) return;
        const rows = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
        const at = rows.indexOf(e.currentTarget);
        const next = rows[at + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) {
          e.preventDefault();
          next.focus();
        }
      }}
    />
  );
}
