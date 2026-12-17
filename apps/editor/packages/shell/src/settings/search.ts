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

// Settings search (the brief's 12.02): a query finds a setting by its
// name, the names it had and what people call it (the aliases), by its
// value as it reads now ("dark", "mm") and by its owner ("this session",
// "provided by the host"); a page by its title and aliases; a row of the
// active document by its name and aliases ("bleed" finds Document setup).
// Exact names and exact aliases rank first, then a name or an alias that
// starts with the query, then one that contains it, then a value or an
// owner.

import type { Strings } from "@paged-media/strings";

import type { EditorScope } from "../state/editor-scope";
import { settingBinding } from "./bindings";
import {
  aliasesOf,
  DIRECTORY_ENTRIES,
  DOCUMENT_ROWS,
  entryLabel,
  formatSettingValue,
  GROUP_TITLES,
  groupOfPage,
  PAGE_TITLES,
  SETTINGS_PAGES,
  type SettingsPageId,
} from "./directory";
import { OWNER, ownerLabel } from "./rows";

export interface SettingsResult {
  kind: "setting" | "page" | "document";
  id: string;
  title: string;
  /** Where it lives: "Appearance and language › Interface appearance". */
  path: string;
  /** Its value as it reads now (a setting). */
  value?: string;
  /** Whose it is: this browser, this session, the document, the host. */
  owner: string;
  page: SettingsPageId;
  /** The control a choice reveals and focuses (`data-setting-control`). */
  focus: string | null;
  rank: number;
}

const fold = (s: string) =>
  s
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/** How well `text` answers `q`: 0 exact, 1 a prefix, 2 inside it, plus
 *  `base`; null when it does not. */
function match(q: string, text: string, base: number): number | null {
  const t = fold(text);
  if (t === q) return base;
  if (t.startsWith(q)) return base + 1;
  if (t.includes(q)) return base + 2;
  return null;
}

/** An alias ranks just after a name that matches as well: an exact alias
 *  beside the exact names, ahead of a name the query only begins. */
const ALIAS = 0.5;

const best = (...ranks: Array<number | null>): number | null => {
  const found = ranks.filter((r): r is number => r !== null);
  return found.length ? Math.min(...found) : null;
};

function pathOf(strings: Strings, page: SettingsPageId): string {
  const group = groupOfPage(page);
  const title = strings.t(PAGE_TITLES[page]);
  return group ? `${strings.t(GROUP_TITLES[group.id])} › ${title}` : title;
}

/** The results of `query` in `scope`'s editor, best first. */
export function searchSettings(
  strings: Strings,
  scope: EditorScope,
  query: string,
  documentName: string | null,
): SettingsResult[] {
  const q = fold(query.trim());
  if (!q) return [];
  const out: SettingsResult[] = [];
  for (const entry of DIRECTORY_ENTRIES) {
    const page = entry.section as SettingsPageId | null;
    if (!page || !SETTINGS_PAGES.includes(page)) continue;
    const binding = settingBinding(entry.id);
    const value = binding
      ? formatSettingValue(strings, entry.id, binding.get(scope))
      : undefined;
    const owner = ownerLabel(strings, scope, entry);
    const title = entryLabel(strings, entry);
    const rank = best(
      match(q, title, 0),
      match(q, entry.label, 0),
      ...aliasesOf(strings, entry.id).map((a) => match(q, a, ALIAS)),
      value === undefined ? null : match(q, value, 20),
      match(q, owner, 30),
    );
    if (rank === null) continue;
    out.push({
      kind: "setting",
      id: entry.id,
      title,
      path: pathOf(strings, page),
      value,
      owner,
      page,
      focus: entry.id,
      rank,
    });
  }
  for (const page of SETTINGS_PAGES) {
    const title = strings.t(PAGE_TITLES[page]);
    const rank = best(
      match(q, title, 0),
      match(q, PAGE_TITLES[page], 0),
      ...aliasesOf(strings, `page.${page}`).map((a) => match(q, a, ALIAS)),
    );
    if (rank === null) continue;
    out.push({
      kind: "page",
      id: `page.${page}`,
      title,
      path: pathOf(strings, page),
      owner: "",
      page,
      focus: null,
      rank: rank + 0.5,
    });
  }
  const docOwner = documentName
    ? `${strings.t(OWNER.publication)} · ${documentName}`
    : strings.t(OWNER.publication);
  for (const row of DOCUMENT_ROWS) {
    const title = strings.t(row.title);
    const rank = best(
      match(q, title, 0),
      ...aliasesOf(strings, row.id).map((a) => match(q, a, ALIAS)),
      match(q, docOwner, 30),
    );
    if (rank === null) continue;
    out.push({
      kind: "document",
      id: row.id,
      title,
      path: pathOf(strings, row.page),
      owner: docOwner,
      page: row.page,
      focus: row.id,
      rank,
    });
  }
  return out.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
}
