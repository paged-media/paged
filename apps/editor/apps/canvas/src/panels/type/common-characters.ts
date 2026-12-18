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

// The Glyphs panel's Common characters (the brief's 17.08): a curated
// subset, each with its Unicode name. The names are Unicode's own (data,
// written in sentence case), not interface words: they stay English in
// every locale, as a code point does. The full character map of a font
// lands with the engine's glyph coverage; until then the grid says it is
// a subset.

export interface CommonCharacter {
  readonly char: string;
  /** The Unicode character name, in sentence case. */
  readonly name: string;
}

export const COMMON_CHARACTERS: readonly CommonCharacter[] = [
  { char: "–", name: "En dash" },
  { char: "—", name: "Em dash" },
  { char: "·", name: "Middle dot" },
  { char: "•", name: "Bullet" },
  { char: "…", name: "Horizontal ellipsis" },
  { char: "“", name: "Left double quotation mark" },
  { char: "”", name: "Right double quotation mark" },
  { char: "‘", name: "Left single quotation mark" },
  { char: "’", name: "Right single quotation mark" },
  { char: "„", name: "Double low-9 quotation mark" },
  { char: "«", name: "Left-pointing double angle quotation mark" },
  { char: "»", name: "Right-pointing double angle quotation mark" },
  { char: "¶", name: "Pilcrow sign" },
  { char: "§", name: "Section sign" },
  { char: "†", name: "Dagger" },
  { char: "‡", name: "Double dagger" },
  { char: "©", name: "Copyright sign" },
  { char: "®", name: "Registered sign" },
  { char: "™", name: "Trade mark sign" },
  { char: "°", name: "Degree sign" },
  { char: "′", name: "Prime" },
  { char: "″", name: "Double prime" },
  { char: "×", name: "Multiplication sign" },
  { char: "÷", name: "Division sign" },
  { char: "±", name: "Plus-minus sign" },
  { char: "−", name: "Minus sign" },
  { char: "½", name: "Vulgar fraction one half" },
  { char: "¼", name: "Vulgar fraction one quarter" },
  { char: "¾", name: "Vulgar fraction three quarters" },
  { char: "€", name: "Euro sign" },
  { char: "£", name: "Pound sign" },
  { char: "¥", name: "Yen sign" },
  { char: "¢", name: "Cent sign" },
  { char: "@", name: "Commercial at" },
  { char: "&", name: "Ampersand" },
  { char: "%", name: "Percent sign" },
  { char: "#", name: "Number sign" },
  { char: "á", name: "Latin small letter a with acute" },
  { char: "à", name: "Latin small letter a with grave" },
  { char: "â", name: "Latin small letter a with circumflex" },
  { char: "ä", name: "Latin small letter a with diaeresis" },
  { char: "ã", name: "Latin small letter a with tilde" },
  { char: "é", name: "Latin small letter e with acute" },
  { char: "è", name: "Latin small letter e with grave" },
  { char: "ñ", name: "Latin small letter n with tilde" },
  { char: "ç", name: "Latin small letter c with cedilla" },
  { char: "ß", name: "Latin small letter sharp s" },
  { char: "ﬁ", name: "Latin small ligature fi" },
  { char: "ﬂ", name: "Latin small ligature fl" },
  { char: "ﬀ", name: "Latin small ligature ff" },
];

/** "U+FB01". */
export function codePointOf(char: string): string {
  const cp = char.codePointAt(0) ?? 0;
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** The characters `query` finds: a code point ("U+FB01", "fb01"), the
 *  character itself, or every word of it in the name ("ligature fi"). */
export function findCharacters(query: string): readonly CommonCharacter[] {
  const q = query.trim();
  if (!q) return COMMON_CHARACTERS;
  const hex = /^(?:u\+?)?([0-9a-f]{2,6})$/i.exec(q);
  if (hex) {
    const cp = Number.parseInt(hex[1]!, 16);
    const byCode = COMMON_CHARACTERS.filter(
      (c) => c.char.codePointAt(0) === cp,
    );
    if (byCode.length > 0) return byCode;
  }
  if ([...q].length === 1) return COMMON_CHARACTERS.filter((c) => c.char === q);
  const words = q.toLowerCase().split(/\s+/);
  return COMMON_CHARACTERS.filter((c) => {
    const name = c.name.toLowerCase().split(/[\s-]+/);
    return words.every((w) => name.some((n) => n.startsWith(w)));
  });
}
