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

// A tab row with ONE keyboard entry point (Direct Layout DL-11.10, the
// brief's "Panel tabs"):
//
//   · `TabList` is the `role="tablist"` row. Inside it a `Tab` is a tab
//     stop only while it is the selected one (roving tabindex), so Tab
//     moves from the row straight into the active view. The arrow keys
//     move among the tabs (Left / Right, or Up / Down when vertical;
//     mirrored in a right-to-left row), Home and End reach the first and
//     the last. Activation is automatic by default: the tab an arrow
//     lands on is chosen (its click runs), as a panel's view switcher
//     expects. `activation="manual"` only moves the focus; Enter or Space
//     then chooses, as on any button.
//   · `TabPanel` is the view a tab shows. It stays mounted while another
//     tab is chosen (hidden, so nothing in it takes the focus), so a
//     view keeps its query, its selection and its scroll offset.
//
// A `Tab` outside a `TabList` keeps its old behaviour: a tab stop of its
// own, for a row that handles its keys itself.

import * as React from "react";

/** Set by `TabList` for the `Tab`s inside it. */
export const TabListContext = React.createContext<boolean>(false);

export type TabListProps = {
  /** The row's name, in words ("Style families"). */
  label: string;
  /** Default horizontal. */
  orientation?: "horizontal" | "vertical";
  /** `automatic` (default): an arrow key chooses the tab it lands on;
   *  `manual`: it only moves the focus. */
  activation?: "automatic" | "manual";
} & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "role" | "aria-label" | "aria-orientation"
>;

/** The tabs of one row, in document order, that can take the focus. */
function tabsOf(row: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>('[role="tab"]')].filter(
    (t) =>
      t.closest('[role="tablist"]') === row &&
      !(t as HTMLButtonElement).disabled,
  );
}

/** Where a key moves the focus from `at` of `count` tabs; null for a key
 *  the row does not handle. */
function step(
  key: string,
  at: number,
  count: number,
  vertical: boolean,
  rtl: boolean,
): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const forward = vertical ? "ArrowDown" : rtl ? "ArrowLeft" : "ArrowRight";
  const back = vertical ? "ArrowUp" : rtl ? "ArrowRight" : "ArrowLeft";
  if (key === forward) return (at + 1) % count;
  if (key === back) return (at - 1 + count) % count;
  return null;
}

/** A `role="tablist"` row with one tab stop and arrow, Home and End keys. */
export function TabList(props: TabListProps): React.ReactElement {
  const {
    label,
    orientation = "horizontal",
    activation = "automatic",
    onKeyDown,
    className,
    ...rest
  } = props;
  // A row of tabs has one look (the shell's `.pg-switch`); tabs one under
  // another (the settings' pages) are their caller's.
  const look = orientation === "horizontal" ? "pg-switch" : undefined;
  return (
    <TabListContext value={true}>
      <div
        {...rest}
        className={[look, className].filter(Boolean).join(" ") || undefined}
        role="tablist"
        aria-label={label}
        aria-orientation={orientation}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
          const row = e.currentTarget;
          const tab = (e.target as HTMLElement).closest<HTMLElement>(
            '[role="tab"]',
          );
          if (!tab || tab.closest('[role="tablist"]') !== row) return;
          const tabs = tabsOf(row);
          const at = tabs.indexOf(tab);
          if (at < 0) return;
          const rtl =
            typeof getComputedStyle === "function" &&
            getComputedStyle(row).direction === "rtl";
          const to = step(
            e.key,
            at,
            tabs.length,
            orientation === "vertical",
            rtl,
          );
          if (to === null) return;
          e.preventDefault();
          const next = tabs[to]!;
          next.focus();
          if (
            activation === "automatic" &&
            next.getAttribute("aria-selected") !== "true"
          )
            next.click();
        }}
      />
    </TabListContext>
  );
}

export type TabPanelProps = {
  /** Whether its tab is the chosen one. */
  selected: boolean;
  /** The id of its tab (`aria-labelledby`). */
  labelledBy?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "role" | "hidden">;

/** The view of one tab: mounted while hidden, so it keeps its state. The
 *  panel's own scroll offset comes back when it is shown again (a hidden
 *  box has none to keep). */
export function TabPanel(props: TabPanelProps): React.ReactElement {
  const { selected, labelledBy, onScroll, ...rest } = props;
  const ref = React.useRef<HTMLDivElement | null>(null);
  const scrolled = React.useRef(0);
  React.useLayoutEffect(() => {
    if (selected && ref.current && scrolled.current > 0)
      ref.current.scrollTop = scrolled.current;
  }, [selected]);
  return (
    <div
      {...rest}
      ref={ref}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!selected}
      onScroll={(e) => {
        scrolled.current = e.currentTarget.scrollTop;
        onScroll?.(e);
      }}
    />
  );
}
