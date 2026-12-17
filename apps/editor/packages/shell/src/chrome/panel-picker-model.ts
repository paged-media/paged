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

// The All panels picker's model (the brief's 07.01): which panels it
// offers and in what order. The registry is the source of the ids; the
// host profile filters them BEFORE any ranking (a panel the profile does
// not offer is never a result, however well it matches), and developer
// surfaces are never offered. A query ranks the rest by the panel's name,
// then the words the editor already holds for it (its show command's
// keywords, its Window row's aliases), then its Window category and its
// owner.

/** One panel the picker can offer. */
export interface PickerEntry {
  readonly id: string;
  readonly title: string;
  /** Who contributes it: "Core", or a module's or plugin's name. */
  readonly owner: string;
  /** More words it is found by (keywords, aliases), lower or any case. */
  readonly aliases: readonly string[];
  /** Its Window menu category, when it has one. */
  readonly category: string | null;
}

/** A panel as the registry holds it (the fields the picker reads). */
export interface PickerSource {
  readonly id: string;
  readonly title: string;
  readonly source?: string;
  readonly devOnly?: boolean;
  readonly windowCategory?: string;
}

/** The offered panels: profile-filtered first, then described. */
export function pickerEntries(
  panels: readonly PickerSource[],
  allows: (id: string) => boolean,
  describe: {
    owner(source: string | undefined): string;
    aliases(id: string): readonly string[];
  },
): PickerEntry[] {
  return panels
    .filter((p) => p.id !== "paged.canvas" && !p.devOnly && allows(p.id))
    .map((p) => ({
      id: p.id,
      title: p.title,
      owner: describe.owner(p.source),
      aliases: describe.aliases(p.id),
      category: p.windowCategory ?? null,
    }));
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase();

/** How well `text` matches `q` (folded): 4 whole, 3 prefix, 2 a word's
 *  start, 1 inside, 0 not at all. */
function matchOf(text: string, q: string): number {
  const t = fold(text);
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;
  if (t.split(/[\s\-–—/·(),.]+/).some((w) => w.startsWith(q))) return 2;
  return t.includes(q) ? 1 : 0;
}

/** The entry's score for the query: its name first (40 and up), then its
 *  aliases (10 and up), then its category or owner (1 to 4). 0: no match. */
export function scoreOf(entry: PickerEntry, query: string): number {
  const q = fold(query.trim());
  if (q === "") return 1;
  const name = matchOf(entry.title, q);
  if (name > 0) return 40 + name * 10;
  const alias = Math.max(0, ...entry.aliases.map((a) => matchOf(a, q)));
  if (alias > 0) return 10 + alias * 5;
  return Math.max(
    entry.category ? matchOf(entry.category, q) : 0,
    matchOf(entry.owner, q),
  );
}

/** The entries matching `query`, best first; ties by name. An empty query
 *  lists every entry by name. */
export function rankEntries(
  entries: readonly PickerEntry[],
  query: string,
): PickerEntry[] {
  return entries
    .map((e) => ({ e, s: scoreOf(e, query) }))
    .filter(({ s }) => s > 0)
    .sort((a, b) => b.s - a.s || a.e.title.localeCompare(b.e.title))
    .map(({ e }) => e);
}
