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
// browser. Each keeps its registration id; the switch over each swaps the
// browser to another family in place. It holds the three the brief names
// (and the table or cell browser while that is the one shown); the panel's
// menu has table and cell styles, so no name is ever cut. Components stay
// out until the engine has them (16.03).

import { useEffect, useRef, useState, type RefObject } from "react";

import {
  Icon,
  PanelMenu,
  PanelMenuButton,
  cockpitActionsOf,
  scoped,
  useActiveStyleReview,
  useCanvasClient,
  useEditorScope,
  usePaged,
  useRegistries,
  useRegistryView,
  type EditorScope,
  type PanelMenuItem,
} from "@paged-media/shell";
import { NoResults, Tab, TabList } from "@paged-media/panel-kit";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { revealPage } from "../../issues/reveal-targets";
import { pageFolioOf } from "../pages/module/page-folios";
import type { StyleFamily } from "./style-options-target";

const M = defineMessages("app.stylesBrowser", {
  families: "Style families",
  paragraph: "Paragraph",
  character: "Character",
  object: "Object",
  table: "Table",
  cell: "Cell",
  tableStyles: "Table styles",
  cellStyles: "Cell styles",
  findParagraph: "Find paragraph style",
  findCharacter: "Find character style",
  findObject: "Find object style",
  findTable: "Find table style",
  findCell: "Find cell style",
  noMatch: "No style matches “{query}”.",
  uses: "{uses, plural, one {# use} other {# uses}} on {pages, plural, one {# page} other {# pages}}",
  unused: "Not used",
  showUses: "Show a page that uses it",
  page: "Page {page}",
  menu: "Options for styles",
});

/** The browser's families, in switch order, with the panel each one is. */
export const STYLE_FAMILIES: ReadonlyArray<{
  family: StyleFamily;
  panel: string;
  title: string;
  find: string;
  /** Its name in the menu, for a family the switch does not hold. */
  menu?: string;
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
    menu: M.tableStyles,
  },
  {
    family: "cell",
    panel: "paged.cell-styles",
    title: M.cell,
    find: M.findCell,
    menu: M.cellStyles,
  },
];

const familyOf = (family: StyleFamily) =>
  STYLE_FAMILIES.find((f) => f.family === family)!;

/** The family just asked for: its switch takes the focus the one before it
 *  had. */
const askedFamily = scoped("app.stylesFamily", () => ({
  to: null as StyleFamily | null,
}));

/** Show another family's panel where this one was: one browser, five
 *  registrations. */
function showFamily(scope: EditorScope, from: StyleFamily, to: StyleFamily) {
  if (from === to) return;
  scope.get(askedFamily).to = to;
  cockpitActionsOf(scope).replaceTab?.(
    familyOf(from).panel,
    familyOf(to).panel,
  );
}

/** The family switch over a style panel, and the panel's menu: `menu`, then
 *  the families the switch leaves out. */
export function StylesBrowserTabs({
  family,
  menu = [],
}: {
  family: StyleFamily;
  menu?: readonly PanelMenuItem[];
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const asked = scope.get(askedFamily);
    if (asked.to !== family) return;
    asked.to = null;
    own.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [scope, family]);
  // An application has the families its documents have (editor ADR 1267).
  const panels = useRegistryView(useRegistries().panels);
  const families = STYLE_FAMILIES.filter(
    (f) => f.family === family || panels.get(f.panel),
  );
  const others: PanelMenuItem[] = families
    .filter((f) => f.menu && f.family !== family)
    .map((f, i) => ({
      id: `family-${f.family}`,
      label: strings.t(f.menu!),
      onSelect: () => showFamily(scope, family, f.family),
      separator: i === 0 && menu.length > 0,
      data: { "data-styles-family": f.family },
    }));
  return (
    <div ref={own} className="pg-style-families">
      <TabList label={strings.t(M.families)} data-styles-browser={family}>
        {families
          .filter((f) => !f.menu || f.family === family)
          .map((f) => (
            <Tab
              key={f.family}
              selected={f.family === family}

              data-styles-family={f.family}
              onClick={() => showFamily(scope, family, f.family)}
            >
              {strings.t(f.title)}
            </Tab>
          ))}
      </TabList>
      <PanelMenu label={strings.t(M.menu)} items={[...menu, ...others]} />
    </div>
  );
}

/** A family's name ("Paragraph"), as its tab has it. */
export const familyWords = (strings: Strings, family: StyleFamily) =>
  strings.t(familyOf(family).title);

/** "Find paragraph style", the search over the list. */
export const findStyleWords = (strings: Strings, family: StyleFamily) =>
  strings.t(familyOf(family).find);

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

/** A style's uses and the pages (0-based) they stand on. */
export interface StyleUses {
  readonly uses: number;
  readonly pages: readonly number[];
}

/** How long a document rests before the uses of the styles that are not
 *  applied are counted again. */
const REST_MS = 700;

/** How many uses each style has and on which pages (the engine's style
 *  impact without a change). The engine answers one impact at a time, so
 *  they are asked one by one, the applied style's first; after an edit the
 *  rest wait until the document rests, and nothing is asked while an "Edit
 *  style…" review is open: its answers come first. */
export function useStyleUses(
  styles: readonly string[],
  applied: string | null,
): ReadonlyMap<string, StyleUses> {
  const client = useCanvasClient();
  const reviewing = useActiveStyleReview() !== null;
  const [uses, setUses] = useState<ReadonlyMap<string, StyleUses>>(new Map());
  const [change, setChange] = useState(0);
  useEffect(
    () => onDocumentChange(client, () => setChange((n) => n + 1)),
    [client],
  );
  // What is known, and after which change it was read.
  const known = useRef<{
    document: unknown;
    read: Map<string, StyleUses & { change: number }>;
  }>({ document: null, read: new Map() });
  const asked = styles.join("\n");
  useEffect(() => {
    if (reviewing) return;
    let over = false;
    if (known.current.document !== client.openDocument)
      known.current = { document: client.openDocument, read: new Map() };
    const { read } = known.current;
    const fresh = (style: string) => read.get(style)?.change === change;
    const ask = async (style: string) => {
      if (over || fresh(style)) return;
      const report = await client.styleImpact({ style });
      if (report?.found)
        read.set(style, { uses: report.uses, pages: report.pages, change });
    };
    const show = () => {
      if (!over) setUses(new Map(read));
    };
    const askAll = async () => {
      if (applied) {
        await ask(applied);
        show();
      }
      const rest = asked.split("\n").filter((s) => s !== "" && !fresh(s));
      if (rest.length === 0) return;
      if (read.size > 1) await new Promise((r) => setTimeout(r, REST_MS));
      for (const style of rest) await ask(style);
      show();
    };
    // Without an answer a row shows no count.
    void askAll().catch(() => {});
    return () => {
      over = true;
    };
  }, [client, reviewing, asked, applied, change]);
  return uses;
}

/** "12 uses on 8 pages", in words. */
export const usesWords = (strings: Strings, use: StyleUses) =>
  use.uses === 0
    ? strings.t(M.unused)
    : strings.t(M.uses, { uses: use.uses, pages: use.pages.length });

/** "12 uses on 8 pages ↗": the applied style's uses, and the pages they
 *  stand on to go to. */
export function StyleUsesLink({ use }: { use: StyleUses | undefined }) {
  const strings = useStrings();
  const paged = usePaged();
  if (!use) return null;
  const words = usesWords(strings, use);
  const data = {
    "data-style-uses": String(use.uses),
    "data-style-use-pages": String(use.pages.length),
  } as const;
  if (use.pages.length === 0)
    return (
      <span className="pg-panel-note pg-style-unused" {...data}>
        {words}
      </span>
    );
  return (
    <PanelMenuButton
      label={`${words}: ${strings.t(M.showUses)}`}
      className="pg-text-button pg-link-button pg-style-uses"
      align="start"
      side="top"
      data={data}
      items={use.pages.map((index) => {
        const id = paged.document.handle?.pageIds?.[index];
        return {
          id: String(index),
          label: strings.t(M.page, {
            page: id ? pageFolioOf(paged, String(id)) : index + 1,
          }),
          onSelect: () => void revealPage(paged, index),
          data: { "data-style-use-page": String(index + 1) },
        };
      })}
    >
      <span className="pg-foot-menu-words">{words}</span>
      <Icon name="ui-detail" size={18} />
    </PanelMenuButton>
  );
}
