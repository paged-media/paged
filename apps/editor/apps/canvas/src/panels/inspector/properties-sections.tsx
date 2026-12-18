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

// The Properties panel's sections: grouped Frame / Content / Text, common
// ones open and advanced ones collapsed, searched by label and keyword, and
// narrowed to the part of a multi-selection they apply to (D-16).

import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { CompositionNode } from "@paged-media/catalog";
import type { ElementGeometryItem, ElementId } from "@paged-media/client";
import {
  CompositionRenderer,
  compositionTerms,
  Icon,
  keywordTerms,
  matchesQuery,
  normalizeSearch,
  PropertySearchProvider,
  SelectionSubset,
  useScopedSearch,
  useSelection,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import {
  useInspectorDisclosure,
  type InspectorDisclosure,
  type SectionLevel,
} from "./inspector-disclosure";
import { M } from "./properties-messages";
import { type InspectorKind, sameId } from "./properties-routing";
import { controlNear, textHits } from "./properties-search";

type Group = "frame" | "content" | "text";

/** One section of the inspector. */
export interface SectionDef {
  /** `data-properties-section`. */
  id: string;
  group: Group;
  level: SectionLevel;
  title: string;
  /** A composition it renders (its labels are searched). */
  composition?: CompositionNode;
  /** Or a body of its own (a plugin's panel; its text is searched). */
  body?: ReactNode;
  /** Synonyms and keywords, comma-separated (a localized message). */
  keywords: string;
  /** For a multi-selection: the objects it applies to (D-16). */
  applies?: (geometry: ElementGeometryItem | undefined) => boolean;
  attrs?: Record<string, string>;
  /** What the section holds that should show while it is closed (an
   *  output exception: "Excluded", "Overprint"), on its header. */
  badges?: readonly string[];
}

const NO_SEARCH: { query: string; dom: string[] } = { query: "", dom: [] };

const GROUP_TITLE: Record<Group, string> = {
  frame: M.groupFrame,
  content: M.groupContent,
  text: M.groupText,
};

export function InspectorSections(props: {
  kind: InspectorKind;
  sections: SectionDef[];
  elementSelection: readonly ElementId[];
  elementGeometry: readonly ElementGeometryItem[];
}) {
  const strings = useStrings();
  const { setElementSelection } = useSelection();
  const disclosure = useInspectorDisclosure(props.kind);
  // The query, and the sections whose RENDERED text matched it when it was
  // typed (a plugin's rows; collapsed bodies stay rendered for this). Held
  // for one scope, the kind and its targets (Direct Layout 11.24): another
  // target starts with no query.
  const scope = `${props.kind}\u0000${props.elementSelection
    .map((id) => JSON.stringify(id))
    .join(",")}`;
  const [search, setSearch] = useScopedSearch<{
    query: string;
    dom: string[];
  }>(scope, NO_SEARCH);
  const bodies = useRef(new Map<string, HTMLElement>());
  const listRef = useRef<HTMLDivElement | null>(null);
  const query = search.query;
  const active = normalizeSearch(query) !== "";

  const onQuery = (next: string) => {
    const dom: string[] = [];
    if (normalizeSearch(next) !== "")
      for (const [id, el] of bodies.current)
        if (matchesQuery(next, [el.textContent ?? ""])) dom.push(id);
    setSearch({ query: next, dom });
  };

  // Mark the matching labels in the shown sections (a highlight, not a
  // filter); cleared with the query.
  useLayoutEffect(() => {
    const root = listRef.current;
    if (!root || !active) return;
    const hits = textHits(root, query);
    for (const el of hits) el.setAttribute("data-search-hit", "");
    hits[0]?.scrollIntoView?.({ block: "nearest" });
    return () => {
      for (const el of hits) el.removeAttribute("data-search-hit");
    };
  }, [query, active]);

  const total = props.elementSelection.length;
  const geometryOf = (id: ElementId) =>
    props.elementGeometry.find((g) => sameId(g.id, id));

  interface Shown {
    def: SectionDef;
    match: boolean;
    subset: ElementId[] | null;
  }
  const shown: Shown[] = [];
  for (const def of props.sections) {
    let subset: ElementId[] | null = null;
    if (def.applies && total >= 2) {
      const compatible = props.elementSelection.filter((id) =>
        def.applies!(geometryOf(id)),
      );
      if (compatible.length === 0) continue;
      if (compatible.length < total) subset = compatible;
    }
    const terms = [
      def.title,
      strings.t(GROUP_TITLE[def.group]),
      ...keywordTerms(def.keywords),
      ...(def.composition ? compositionTerms(def.composition) : []),
    ];
    const match =
      active && (matchesQuery(query, terms) || search.dom.includes(def.id));
    shown.push({ def, match, subset });
  }
  const groupsShown = [...new Set(shown.map((s) => s.def.group))];
  const ordered = groupsShown.flatMap((g) =>
    shown.filter((s) => s.def.group === g),
  );
  const anyMatch = ordered.some((s) => s.match);

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && query !== "") {
      e.preventDefault();
      e.stopPropagation();
      onQuery("");
    } else if (e.key === "Enter" && active) {
      // The first matching field takes focus: the one by a matching label,
      // else the first of the first matching section (a synonym names the
      // section, not a label in it).
      e.preventDefault();
      const root = listRef.current;
      const hit = root?.querySelector("[data-search-hit]");
      const section = root?.querySelector(
        "[data-search-match] > [data-properties-section]",
      );
      const control = hit
        ? controlNear(hit)
        : (section?.querySelector<HTMLElement>(
            "input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
          ) ?? null);
      control?.focus();
    }
  };

  return (
    <PropertySearchProvider query={active ? query : ""}>
      <div className="px-3 pb-2" data-inspector-search>
        <div
          className="flex h-[28px] items-center gap-[6px] rounded-[6px] border border-input bg-background px-2"
          style={{ color: "var(--pg-muted-fg)" }}
        >
          <Icon name="ui-search" size={13} />
          <input
            type="search"
            value={query}
            placeholder={strings.t(M.search)}
            aria-label={strings.t(M.search)}
            data-inspector-search-input
            className="min-w-0 flex-1 bg-transparent text-[12px] outline-none"
            style={{ color: "var(--pg-fg)" }}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onSearchKey}
          />
          {query !== "" && (
            <button
              type="button"
              aria-label={strings.t(M.clearSearch)}
              title={strings.t(M.clearSearch)}
              data-inspector-search-clear
              className="border-0 bg-transparent p-0"
              onClick={() => onQuery("")}
            >
              <Icon name="ui-x" size={12} />
            </button>
          )}
        </div>
        {active && !anyMatch && (
          <div className="pg-ui-xs pt-2" data-inspector-no-match role="status">
            {strings.t(M.noMatch, { query })}
          </div>
        )}
      </div>
      <div
        ref={listRef}
        className="p-3 pt-0 flex flex-col gap-3"
        data-inspector-sections
      >
        {ordered.map(({ def, match, subset }, i) => {
          const firstOfGroup =
            i === 0 || ordered[i - 1]!.def.group !== def.group;
          return (
            <div key={def.id} className="contents">
              {groupsShown.length > 1 && firstOfGroup && (
                <div
                  className="pg-label"
                  data-inspector-group={def.group}
                  hidden={
                    active &&
                    !ordered.some((s) => s.match && s.def.group === def.group)
                  }
                >
                  {strings.t(GROUP_TITLE[def.group])}
                </div>
              )}
              <InspectorSection
                def={def}
                disclosure={disclosure}
                searching={active}
                match={match}
                subset={subset}
                total={total}
                onSelect={(ids) => setElementSelection([...ids])}
                registerBody={(el) => {
                  if (el) bodies.current.set(def.id, el);
                  else bodies.current.delete(def.id);
                }}
              />
            </div>
          );
        })}
      </div>
    </PropertySearchProvider>
  );
}

function InspectorSection(props: {
  def: SectionDef;
  disclosure: InspectorDisclosure;
  searching: boolean;
  match: boolean;
  subset: ElementId[] | null;
  total: number;
  onSelect: (ids: readonly ElementId[]) => void;
  registerBody: (el: HTMLElement | null) => void;
}) {
  const strings = useStrings();
  const {
    def,
    disclosure,
    searching,
    match,
    subset,
    total,
    onSelect,
    registerBody,
  } = props;
  const remembered = disclosure.isOpen(def.id, def.level);
  // A search opens a matching section for as long as it lasts; the
  // remembered state comes back with the query cleared.
  const open = searching ? match : remembered;
  const hidden = searching && !match;
  const content = def.composition ? (
    <CompositionRenderer composition={def.composition} />
  ) : (
    def.body
  );
  return (
    <section
      data-inspector-section={def.id}
      data-section-level={def.level}
      data-section-open={open ? "true" : "false"}
      data-search-match={searching && match ? "" : undefined}
      data-applies-count={subset ? subset.length : undefined}
      hidden={hidden}
      className="-mx-3 border-t border-input px-3"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          data-section-header={def.id}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between border-0 bg-transparent py-[8px] text-left"
          onClick={() => {
            if (!searching) disclosure.setOpen(def.id, !remembered);
          }}
        >
          <span
            className="whitespace-nowrap text-[12px] font-semibold"
            style={{
              color: "var(--pg-fg)",
              background:
                searching && match
                  ? "color-mix(in srgb, var(--pg-primary) 22%, transparent)"
                  : undefined,
              borderRadius: 3,
              padding: "0 2px",
            }}
          >
            {def.title}
          </span>
          {def.badges && def.badges.length > 0 ? (
            <span className="flex min-w-0 flex-1 justify-end gap-1">
              {def.badges.map((b) => (
                <span
                  key={b}
                  data-section-badge={b}
                  className="pg-ui-xs whitespace-nowrap rounded-[3px] px-1"
                  style={{
                    color: "var(--pg-warning-fg)",
                    background: "var(--pg-warning-bed)",
                  }}
                >
                  {b}
                </span>
              ))}
            </span>
          ) : null}
          <Icon
            name={open ? "ui-chevron-down" : "ui-chevron-right"}
            size={14}
            style={{ color: "var(--pg-muted-fg)" }}
          />
        </button>
        {subset && (
          <span
            className="pg-ui-xs whitespace-nowrap"
            data-applies-to
            title={strings.t(M.appliesTo, {
              count: subset.length,
              total,
            })}
          >
            {strings.t(M.appliesTo, {
              count: subset.length,
              total,
            })}
            {" · "}
            <button
              type="button"
              data-select-compatible
              className="border-0 bg-transparent p-0 underline"
              onClick={() => onSelect(subset)}
            >
              {strings.t(M.selectThese)}
            </button>
          </span>
        )}
      </div>
      <div
        ref={registerBody}
        hidden={!open}
        className="pb-3"
        data-properties-section={def.id}
        {...def.attrs}
      >
        {subset ? (
          <SelectionSubset ids={subset}>{content}</SelectionSubset>
        ) : (
          content
        )}
      </div>
    </section>
  );
}
