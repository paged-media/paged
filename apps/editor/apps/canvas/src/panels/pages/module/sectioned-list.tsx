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

// The sections of a Pages view (Direct Layout §03: the section named over
// its spreads). The panel's one header row names the section at the top of
// the list, with its disclosure; the list names every later section in
// place. So the first rows are pages, not headings, and scrolling into a
// section moves its name into the header.

import { useState, type ReactNode, type Ref, type UIEvent } from "react";

import { Icon } from "@paged-media/shell";

import { M } from "./messages";
import type { MapSpread, PageMap } from "./page-map";
import { usePageStrings } from "./page-words";
import { groupBySection, sectionTitle, sectionWords } from "./sections";
import * as s from "./styles";

/** Which sections are closed, and which one the list's top shows. */
export interface SectionsState {
  readonly top: number;
  readonly collapsed: ReadonlySet<number>;
  toggle(section: number): void;
  /** Open a section something in it is revealed in. */
  open(section: number): void;
  onScroll(e: UIEvent<HTMLElement>): void;
}

export function useSections(map: PageMap): SectionsState {
  const first = map.sections.length > 0 ? 0 : -1;
  const [at, setAt] = useState(first);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  return {
    top: at >= 0 && at < map.sections.length ? at : first,
    collapsed,
    toggle(section) {
      const next = new Set(collapsed);
      if (!next.delete(section)) next.add(section);
      setCollapsed(next);
    },
    open(section) {
      if (!collapsed.has(section)) return;
      const next = new Set(collapsed);
      next.delete(section);
      setCollapsed(next);
    },
    onScroll(e) {
      const list = e.currentTarget;
      let top = first;
      for (const el of list.querySelectorAll<HTMLElement>(
        "[data-page-section]",
      )) {
        // Its own heading in the list has gone under the header.
        if (rowsOffset(el) > list.scrollTop + 1) break;
        top = Number(el.dataset["pageSection"]);
      }
      setAt(top);
    },
  };
}

/** Where the rows of a section begin in its list: under its heading. */
function rowsOffset(section: HTMLElement): number {
  const heading = section.querySelector<HTMLElement>("[data-later-section]");
  return section.offsetTop + (heading?.offsetHeight ?? 0);
}

/** Scroll `list` to the element whose `attr` is `id`: with its section's
 *  first rows at the top where both fit, else just enough to show it. */
export function revealInSection(
  list: HTMLElement | null,
  attr: string,
  id: string,
): void {
  const el = list?.querySelector<HTMLElement>(`[${attr}="${CSS.escape(id)}"]`);
  const section = el?.closest<HTMLElement>("[data-page-section]");
  if (!list || !el || !section) return;
  const from = rowsOffset(section);
  const box = el.getBoundingClientRect();
  const top = box.top - list.getBoundingClientRect().top + list.scrollTop;
  if (list.clientHeight > 0 && top + box.height - from <= list.clientHeight)
    list.scrollTop = from;
  else el.scrollIntoView?.({ block: "nearest" });
}

/** Whether the document names its sections (one unnamed start is none). */
const named = (map: PageMap) =>
  map.sections.length > 1 || !!map.sections[0]?.id;

/** A section's name with its disclosure; "All pages" where the document
 *  names no section. */
export function SectionHeading({
  map,
  section,
  sections,
}: {
  map: PageMap;
  section: number;
  sections: SectionsState;
}) {
  const strings = usePageStrings();
  if (!named(map))
    return (
      <h3 className="pg-panel-heading" style={s.sectionName}>
        {strings.t(M.allPages)}
      </h3>
    );
  const open = !sections.collapsed.has(section);
  const { order, name } = sectionWords(strings, map, section);
  const title = sectionTitle(strings, map, section);
  return (
    <button
      type="button"
      aria-expanded={open}
      data-section-toggle={section}
      title={title}
      onClick={() => sections.toggle(section)}
      className="pg-text-button"
      style={s.sectionToggle}
    >
      <Icon name={open ? "ui-chevron-down" : "ui-chevron-right"} size={14} />
      <span style={s.sectionWords}>
        <span style={s.sectionOrder}>{order}</span>
        {name}
      </span>
    </button>
  );
}

/** `units` under the section each starts in, in one scrolling list. */
export function SectionedList({
  map,
  units,
  sections,
  listRef,
  data,
  before,
  children,
}: {
  map: PageMap;
  units: readonly MapSpread[];
  sections: SectionsState;
  listRef?: Ref<HTMLDivElement>;
  /** The list's `data-*` hook. */
  data: Readonly<Record<`data-${string}`, string>>;
  /** What scrolls with the list, above its first section. */
  before?: ReactNode;
  children: (units: readonly MapSpread[]) => ReactNode;
}) {
  return (
    <div
      ref={listRef}
      {...data}
      className="pg-panel-scroll"
      style={s.scroller}
      onScroll={sections.onScroll}
    >
      {before}
      {groupBySection(units).map(({ section, spreads }, i) => (
        <section key={section} data-page-section={section}>
          {i > 0 && named(map) ? (
            <div data-later-section="" style={s.laterSection}>
              <SectionHeading map={map} section={section} sections={sections} />
            </div>
          ) : null}
          {sections.collapsed.has(section) ? null : children(spreads)}
        </section>
      ))}
    </div>
  );
}
