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

// Direct Layout 31.01 — the workbook panel's tasks. Placing a range stays in
// view (Place on page belongs to no group); the less frequent operations sit
// in three groups, Place, Prepare and Style, and one search finds a setting
// in any of them by its section title. A command that leads to a section in
// another group ("Sort range…") asks the panel to show that group.

import {
  createContext,
  useContext,
  useEffect,
  type CSSProperties,
  type ReactElement,
} from "react";
import { Tab, TabList, font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { CHART_STYLE, DOC_STYLES, PLACE, WORKBOOK } from "../messages";

export type WorkbookGroup = "place" | "prepare" | "style";

const GROUPS: readonly WorkbookGroup[] = ["place", "prepare", "style"];

/** Each grouped section, with its title; a section not listed (Place on
 *  page) is always shown. */
const SECTIONS = [
  { id: "charts", group: "place", title: WORKBOOK.chartsSection },
  { id: "structure", group: "prepare", title: WORKBOOK.structureSection },
  { id: "names", group: "prepare", title: WORKBOOK.namesSection },
  { id: "sort", group: "prepare", title: WORKBOOK.sortSection },
  { id: "functions", group: "prepare", title: WORKBOOK.functionsSection },
  { id: "inventory", group: "prepare", title: WORKBOOK.contentsSection },
  { id: "format", group: "style", title: WORKBOOK.formatSection },
  { id: "cell-style", group: "style", title: WORKBOOK.stylesSection },
  { id: "doc-styles", group: "style", title: DOC_STYLES.section },
  { id: "chartStyle", group: "style", title: CHART_STYLE.title },
] as const;

export function groupOf(section: string): WorkbookGroup | null {
  return SECTIONS.find((s) => s.id === section)?.group ?? null;
}

/** Whether a section shows: with a search, every section whose title holds
 *  it; otherwise the selected group's. */
export function sectionShown(
  section: string,
  title: string,
  group: WorkbookGroup,
  query: string,
): boolean {
  const own = groupOf(section);
  if (own === null) return true;
  const needle = query.trim().toLowerCase();
  if (needle) return title.toLowerCase().includes(needle);
  return own === group;
}

/** The panel's current group and search, read by each section. */
export const SectionFilter = createContext<{
  group: WorkbookGroup;
  query: string;
} | null>(null);

export function useSectionShown(section: string, title: string): boolean {
  const f = useContext(SectionFilter);
  return f ? sectionShown(section, title, f.group, f.query) : true;
}

// A request to show a section, per session: the command may run before the
// panel mounts (it opens the panel), so the request waits to be taken.
const reveals = new WeakMap<
  object,
  { pending: string | null; listeners: Set<(section: string) => void> }
>();
function revealOf(session: object) {
  let r = reveals.get(session);
  if (!r) {
    r = { pending: null, listeners: new Set() };
    reveals.set(session, r);
  }
  return r;
}

/** Ask the workbook panel to show `section` (its group, no search). */
export function revealWorkbookSection(session: object, section: string): void {
  const r = revealOf(session);
  if (r.listeners.size === 0) r.pending = section;
  for (const l of r.listeners) l(section);
}

/** The group a waiting request names (taken), or Place. */
export function initialGroup(session: object): WorkbookGroup {
  const r = revealOf(session);
  const section = r.pending;
  r.pending = null;
  return (section && groupOf(section)) || "place";
}

/** Follow the requests while the panel is mounted: show the section's
 *  group and drop a search that would hide it. */
export function useRevealRequests(
  session: object,
  setGroup: (group: WorkbookGroup) => void,
  setQuery: (query: string) => void,
): void {
  useEffect(() => {
    const r = revealOf(session);
    const l = (section: string) => {
      const g = groupOf(section);
      if (!g) return;
      setQuery("");
      setGroup(g);
    };
    r.listeners.add(l);
    return () => {
      r.listeners.delete(l);
    };
  }, [session, setGroup, setQuery]);
}

const search: CSSProperties = {
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-field, var(--pg-bg))",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "4px 8px",
  width: "100%",
  boxSizing: "border-box",
};

const tabStyle: CSSProperties = {
  font: `500 12px ${font.sans}`,
  padding: "4px 10px",
  border: "none",
  borderRadius: radius.sm,
  cursor: "pointer",
};

/** The three groups and the search over every section title. */
export function GroupBar(props: {
  group: WorkbookGroup;
  onGroup: (group: WorkbookGroup) => void;
  query: string;
  onQuery: (query: string) => void;
}): ReactElement {
  const { t } = useStrings();
  const needle = props.query.trim();
  const none =
    needle !== "" &&
    !SECTIONS.some((s) =>
      t(s.title).toLowerCase().includes(needle.toLowerCase()),
    );
  return (
    <div
      data-workbook-groups
      style={{
        display: "flex",
        flexDirection: "column",
        gap: space[1],
        margin: `${space[2]} 0`,
      }}
    >
      <TabList label={t(PLACE.groups)} style={{ display: "flex", gap: 2 }}>
        {GROUPS.map((g) => (
          <Tab
            key={g}
            selected={props.group === g && needle === ""}
            data-workbook-group={g}
            onClick={() => {
              props.onQuery("");
              props.onGroup(g);
            }}
            style={{
              ...tabStyle,
              color:
                props.group === g && needle === ""
                  ? "var(--pg-selected-ref-fg, var(--pg-fg))"
                  : "var(--pg-fg)",
              background:
                props.group === g && needle === ""
                  ? "var(--pg-selected-ref, var(--pg-muted))"
                  : "transparent",
            }}
          >
            {t(PLACE[g])}
          </Tab>
        ))}
      </TabList>
      <input
        data-workbook-find
        type="search"
        value={props.query}
        onChange={(e) => props.onQuery(e.target.value)}
        placeholder={t(PLACE.find)}
        aria-label={t(PLACE.find)}
        style={search}
      />
      {none && (
        <p
          data-workbook-no-setting
          role="status"
          style={{ margin: 0, font: `11px ${font.sans}` }}
        >
          {t(PLACE.noSetting, { query: needle })}
        </p>
      )}
    </div>
  );
}
