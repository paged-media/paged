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

// The Styles browser (Direct Layout PN-2, the brief's 16.01–16.07): the
// paragraph, character, object, table and cell style panels are one
// browser. Each keeps its registration id; the family tabs over each swap
// the browser to another family in place, a search narrows the list, and
// the applied style says how many uses it has. Components stay out until
// the engine has them (16.03).

import { useEffect, useState, type RefObject } from "react";

import {
  cockpitActionsOf,
  useActiveStyleReview,
  useCanvasClient,
  useEditorScope,
} from "@paged-media/shell";
import { NoResults, Tab } from "@paged-media/panel-kit";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import type { StyleFamily } from "./style-options-panel";

const M = defineMessages("app.stylesBrowser", {
  families: "Style families",
  paragraph: "Paragraph",
  character: "Character",
  object: "Object",
  table: "Table",
  cell: "Cell",
  findParagraph: "Find paragraph style",
  findCharacter: "Find character style",
  findObject: "Find object style",
  findTable: "Find table style",
  findCell: "Find cell style",
  noMatch: "No style matches “{query}”.",
  uses: "{uses, plural, one {# use} other {# uses}} on {pages, plural, one {# page} other {# pages}}",
});

/** The browser's families, in tab order, with the panel each one is. */
export const STYLE_FAMILIES: ReadonlyArray<{
  family: StyleFamily;
  panel: string;
  title: string;
  find: string;
}> = [
  {
    family: "paragraph",
    panel: "paged.paragraph-styles",
    title: M.paragraph,
    find: M.findParagraph,
  },
  {
    family: "character",
    panel: "paged.character-styles",
    title: M.character,
    find: M.findCharacter,
  },
  {
    family: "object",
    panel: "paged.object-styles",
    title: M.object,
    find: M.findObject,
  },
  {
    family: "table",
    panel: "paged.table-styles",
    title: M.table,
    find: M.findTable,
  },
  {
    family: "cell",
    panel: "paged.cell-styles",
    title: M.cell,
    find: M.findCell,
  },
];

/** The family tabs over a style panel. Choosing another family shows its
 *  panel where this one was: one browser, five registrations. */
export function StylesBrowserTabs({ family }: { family: StyleFamily }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const own = STYLE_FAMILIES.find((f) => f.family === family)!;
  return (
    <div
      role="tablist"
      aria-label={strings.t(M.families)}
      data-styles-browser={family}
      className="flex gap-1 overflow-x-auto px-3 pt-2"
      style={{ scrollbarWidth: "none" }}
    >
      {STYLE_FAMILIES.map((f) => {
        const selected = f.family === family;
        return (
          <Tab
            key={f.family}
            selected={selected}
            data-styles-family={f.family}
            onClick={() => {
              if (selected) return;
              const actions = cockpitActionsOf(scope);
              actions.openPanel?.(f.panel);
              actions.closeTab?.(own.panel);
            }}
            style={{
              height: 26,
              padding: "0 9px",
              borderRadius: "var(--radius-md)",
              border: "none",
              background: selected ? "var(--pg-selected-ref)" : "transparent",
              color: selected ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
              fontSize: 12,
              fontWeight: selected ? 600 : 500,
              whiteSpace: "nowrap",
              cursor: selected ? "default" : "pointer",
            }}
          >
            {strings.t(f.title)}
          </Tab>
        );
      })}
    </div>
  );
}

/** The browser's search over its list ("Find paragraph style"). */
export function StyleSearch({
  family,
  query,
  onQuery,
  inputRef,
}: {
  family: StyleFamily;
  query: string;
  onQuery: (query: string) => void;
  /** The field, for Clear filters to return to. */
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const strings = useStrings();
  const words = strings.t(
    STYLE_FAMILIES.find((f) => f.family === family)!.find,
  );
  return (
    <div className="px-3 pt-2">
      <input
        ref={inputRef}
        type="search"
        value={query}
        placeholder={words}
        aria-label={words}
        data-style-search={family}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          // An input method composing owns its keys (Escape too).
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape" && query !== "") {
            e.stopPropagation();
            onQuery("");
          }
        }}
        className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
      />
    </div>
  );
}

/** "No style matches …" for a search that hides every row, with Clear
 *  filters back to the whole list. */
export function NoStyleMatch({
  query,
  onClear,
  search,
}: {
  query: string;
  onClear: () => void;
  search?: RefObject<HTMLInputElement | null>;
}) {
  const strings = useStrings();
  return (
    <NoResults
      attr="data-style-search-empty"
      message={strings.t(M.noMatch, { query: query.trim() })}
      search={search}
      onClear={onClear}
    />
  );
}

/** How many uses a style has and on how many pages (the engine's style
 *  impact without a change). Asked only while no "Edit style…" review is
 *  open: the engine answers one impact at a time, and the review's comes
 *  first. */
export function useStyleUses(
  style: string | null,
): { uses: number; pages: number } | null {
  const client = useCanvasClient();
  const reviewing = useActiveStyleReview() !== null;
  const [answer, setAnswer] = useState<{
    style: string;
    uses: number;
    pages: number;
  } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(
    () => onDocumentChange(client, () => setTick((n) => n + 1)),
    [client],
  );
  useEffect(() => {
    if (!style || reviewing) return;
    let cancelled = false;
    void client
      .styleImpact({ style })
      .then((report) => {
        if (cancelled || !report) return;
        setAnswer({
          style,
          uses: report.uses,
          pages: report.pages.length,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [client, style, reviewing, tick]);
  return answer && answer.style === style
    ? { uses: answer.uses, pages: answer.pages }
    : null;
}

/** "12 uses on 8 pages" for the applied style. */
export function StyleUsesLine({ style }: { style: string | null }) {
  const strings = useStrings();
  const uses = useStyleUses(style);
  if (!uses) return null;
  return (
    <div
      className="px-3 pt-1 text-[11px]"
      style={{ color: "var(--pg-muted-fg)" }}
      data-style-uses={uses.uses}
      data-style-use-pages={uses.pages}
    >
      {strings.t(M.uses, { uses: uses.uses, pages: uses.pages })}
    </div>
  );
}
