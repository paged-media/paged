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

// A cell's number format as the bar shows and sets it (Direct Layout 09.63,
// 09.64): an Excel format code read as a kind, a currency and a number of
// decimals, and built back from them. Only the display changes: the code is
// what `setStyle({ numFmt })` writes, never a value or a formula. Pure.

export type FormatKind = "general" | "number" | "currency" | "percent";

export const FORMAT_KINDS: readonly FormatKind[] = [
  "general",
  "number",
  "currency",
  "percent",
];

/** The currencies the bar offers, by ISO code, with the symbol a code
 *  shows. */
export const CURRENCIES = [
  { code: "EUR", symbol: "€" },
  { code: "USD", symbol: "$" },
  { code: "GBP", symbol: "£" },
  { code: "CHF", symbol: "CHF" },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]["code"];

export interface NumberFormatChoice {
  kind: FormatKind;
  /** The currency of a `currency` format. */
  currency: CurrencyCode;
  /** Decimal places (0–10); none for `general`. */
  decimals: number;
}

export const MAX_DECIMALS = 10;

/** The first section of a code, without its quoted literals, escapes and
 *  bracketed tokens other than a currency's (`[$€-407]` keeps `€`). */
function bareSection(code: string): string {
  const first = code.split(";")[0] ?? "";
  return first
    .replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\./g, "");
}

/** The currency a code shows, by its symbol (quoted or bare). */
function currencyOf(code: string): CurrencyCode | null {
  const first = code.split(";")[0] ?? "";
  const symbols = first.replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1");
  if (/CHF/.test(symbols)) return "CHF";
  for (const c of CURRENCIES) if (symbols.includes(c.symbol)) return c.code;
  return null;
}

/** Read a format code ("" and "General" read as General). */
export function readNumberFormat(code: string | null | undefined): {
  kind: FormatKind;
  currency: CurrencyCode | null;
  decimals: number;
} {
  const raw = (code ?? "").trim();
  if (raw === "" || raw.toLowerCase() === "general")
    return { kind: "general", currency: null, decimals: 0 };
  const bare = bareSection(raw).replace(/"[^"]*"/g, "");
  const point = bare.match(/\.([0#?]+)/);
  const decimals = point ? point[1]!.replace(/[#?]/g, "").length : 0;
  const currency = currencyOf(raw);
  if (currency) return { kind: "currency", currency, decimals };
  if (bare.includes("%")) return { kind: "percent", currency: null, decimals };
  return { kind: "number", currency: null, decimals };
}

/** The code for a choice. A currency shows its symbol before the amount
 *  (`"€"#,##0.00` shows €72.00); a number groups thousands. */
export function buildNumberFormat(choice: NumberFormatChoice): string {
  const d = Math.max(0, Math.min(MAX_DECIMALS, Math.round(choice.decimals)));
  const tail = d > 0 ? `.${"0".repeat(d)}` : "";
  switch (choice.kind) {
    case "general":
      return "General";
    case "number":
      return `#,##0${tail}`;
    case "percent":
      return `0${tail}%`;
    case "currency": {
      const symbol =
        CURRENCIES.find((c) => c.code === choice.currency)?.symbol ?? "€";
      const lead = symbol === "CHF" ? `"CHF "` : `"${symbol}"`;
      return `${lead}#,##0${tail}`;
    }
  }
}

/** The format a choice starts from: the range's own, its currency or EUR. */
export function choiceOf(code: string | null | undefined): NumberFormatChoice {
  const read = readNumberFormat(code);
  return {
    kind: read.kind,
    currency: read.currency ?? "EUR",
    decimals: read.kind === "general" ? 2 : read.decimals,
  };
}
