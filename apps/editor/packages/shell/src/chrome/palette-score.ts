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

// The command palette's ranking (cmdk `filter`). cmdk's default scorer
// matches the query as a scattered subsequence of the whole value — the
// palette's value was "<category> <title> <id>" — so "export" ranked
// "Blend: Expand" first (e·x·p from the title, o·r·t from the id) and a
// long plugin id matched almost any word. Ranking here is by what the
// command is CALLED: every word of the query must start a word of the
// title, the category, an alias or the id, or sit inside the title; the
// title counts most and the id least. No scattered-letter matching.
//
// Aliases (Direct Layout MN-2) are the words a command is also known by:
// its keywords, its menu path and the paths it had before it moved, in
// English and in the editor's language ("Window › Utilities › Script",
// "Fenster › Hilfsprogramme › Skript"). A query that opens an alias ranks
// like one that opens the title. Words compare without case or accents.

/** Lower-cased, accents dropped (`Übersicht` → `ubersicht`). */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Split into words: spaces, punctuation, dots and camelCase humps are all
 *  boundaries (`blendExpand` → blend, expand), in any script. */
function words(text: string): string[] {
  return fold(text.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2"))
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** `scripts` for `script`, `skripte` for `skript`: a plural or an inflected
 *  ending of a word the query spells whole. */
function inflected(token: string, word: string): boolean {
  return (
    token.length >= 4 &&
    word.length >= 3 &&
    token.length - word.length <= 2 &&
    token.startsWith(word)
  );
}

/** How well one query word matches. 0 = not at all. */
function tokenScore(
  token: string,
  title: string,
  titleWords: string[],
  categoryWords: string[],
  aliasWords: string[],
  idWords: string[],
): number {
  if (titleWords.includes(token)) return 1;
  if (titleWords.some((w) => w.startsWith(token))) return 0.85;
  if (titleWords.some((w) => inflected(token, w))) return 0.8;
  if (token.length >= 3 && title.includes(token)) return 0.6;
  if (aliasWords.includes(token)) return 0.55;
  if (aliasWords.some((w) => w.startsWith(token) || inflected(token, w)))
    return 0.5;
  if (categoryWords.some((w) => w.startsWith(token))) return 0.4;
  if (idWords.some((w) => w.startsWith(token))) return 0.25;
  return 0;
}

/** Whether the query's words open `text`'s words, in order. */
function opens(queryWords: string[], text: string): boolean {
  const w = words(text);
  return (
    queryWords.length > 0 &&
    queryWords.length <= w.length &&
    queryWords.every(
      (q, i) =>
        w[i] === q ||
        (i === queryWords.length - 1 && w[i].startsWith(q)) ||
        inflected(q, w[i]),
    )
  );
}

/**
 * cmdk filter: `value` is the command id, `keywords` are
 * `[title, category, ...aliases]`. Returns 0 (hidden) to 1 (best).
 */
export function paletteScore(
  value: string,
  search: string,
  keywords?: readonly string[],
): number {
  const tokens = words(search);
  if (tokens.length === 0) return 1;
  const title = fold(keywords?.[0] ?? "");
  const titleWords = words(keywords?.[0] ?? "");
  const categoryWords = words(keywords?.[1] ?? "");
  const aliases = keywords?.slice(2) ?? [];
  const aliasWords = aliases.flatMap(words);
  const idWords = words(value);
  let sum = 0;
  for (const token of tokens) {
    const s = tokenScore(
      token,
      title,
      titleWords,
      categoryWords,
      aliasWords,
      idWords,
    );
    if (s === 0) return 0;
    sum += s;
  }
  // The word matches fill at most 0.9, so the bonus and the word-count
  // nudge below never push two scores into the cap of 1 together (a tie
  // there would lose the "fewer words edge ahead" rule).
  let score = (sum / tokens.length) * 0.9;
  // The whole query opening the title ("export" → "Export PDF…"), or one
  // of the names the command is also known by (an old menu path), is the
  // strongest single signal there is.
  if (
    title.startsWith(fold(search.trim())) ||
    aliases.some((a) => opens(tokens, a))
  )
    score += 0.09;
  // Fewer words in the title = a more specific hit, a hair ahead.
  score -= Math.min(titleWords.length, 10) * 0.002;
  return Math.max(0.0001, Math.min(1, score));
}
