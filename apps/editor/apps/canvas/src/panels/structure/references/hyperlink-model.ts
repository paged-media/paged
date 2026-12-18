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

// What the Hyperlinks panel says about a link (Direct Layout 20.04), in
// words: its name, where it goes (an address, a page by its folio, a text
// anchor), the links that share its destination, and whether an address
// the user types is well formed. The check is local: nothing is fetched
// while a link is edited, so it can say the format is valid and no more.

import type { HyperlinkSummary, PageSummary } from "@paged-media/client";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.hyperlinksPanel", {
  numbered: "Hyperlink {number}",
  page: "Page {name}",
  aPage: "A page",
  aTextAnchor: "A text anchor",
  valid: "Valid address format. Site availability has not been checked.",
  emptyAddress: "Type the address the link goes to.",
  noScheme:
    "An address starts with https:// (a site) or mailto: (an e-mail address).",
  invalid: "This is not a valid address.",
});

/** Where a link goes. */
export type LinkKind = "url" | "page" | "anchor";

export function linkKind(h: HyperlinkSummary): LinkKind | null {
  if (h.destinationUrl) return "url";
  if (h.destinationPage) return "page";
  return h.destination ? "anchor" : null;
}

const clip = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);

// R13 (ADR 254): a link with no name of its own (the engine falls back to
// its `Self`) is named as InDesign's panel names one: after its URL, else
// "Hyperlink n". The destination is its URL or its page's folio, never the
// destination object's id.

export function hyperlinkName(h: HyperlinkSummary, index: number): string {
  const named =
    h.name && h.name !== h.selfId && !h.name.startsWith("Hyperlink/");
  if (named) return h.name;
  return h.destinationUrl
    ? clip(h.destinationUrl)
    : t(M.numbered, { number: index + 1 });
}

export function hyperlinkDestination(
  h: HyperlinkSummary,
  pages: readonly PageSummary[] | null,
): string | undefined {
  if (h.destinationUrl) return h.destinationUrl;
  if (h.destinationPage) {
    const page = pages?.find((p) => p.selfId === h.destinationPage);
    return page ? t(M.page, { name: page.name ?? page.index }) : t(M.aPage);
  }
  // A text anchor: the summary names no place in words yet.
  return h.destination ? t(M.aTextAnchor) : undefined;
}

/** The key links share when they go to the same place: the same address,
 *  the same page or the same anchor. */
export function destinationKey(h: HyperlinkSummary): string | null {
  if (h.destinationUrl) return `url:${h.destinationUrl}`;
  if (h.destinationPage) return `page:${h.destinationPage}`;
  return h.destination ? `anchor:${h.destination}` : null;
}

/** The links that go where `h` goes, `h` included, in document order. */
export function sameDestination(
  h: HyperlinkSummary,
  all: readonly HyperlinkSummary[],
): HyperlinkSummary[] {
  const key = destinationKey(h);
  return key === null
    ? [h]
    : all.filter((other) => destinationKey(other) === key);
}

/** An address as typed, checked locally. */
export interface AddressCheck {
  ok: boolean;
  /** What to tell the user (valid or what is wrong). */
  message: string;
  /** The address to store (trimmed). */
  address: string;
}

const SCHEMES = new Set(["http:", "https:", "mailto:", "ftp:", "tel:"]);

/** Check `text` as a link address: its syntax only, nothing is requested. */
export function checkAddress(text: string): AddressCheck {
  const address = text.trim();
  if (address === "") return { ok: false, message: t(M.emptyAddress), address };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(address))
    return { ok: false, message: t(M.noScheme), address };
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    // The URL parser refused it: not an address.
    return { ok: false, message: t(M.invalid), address };
  }
  if (!SCHEMES.has(url.protocol))
    return { ok: false, message: t(M.noScheme), address };
  const web = url.protocol !== "mailto:" && url.protocol !== "tel:";
  const wellFormed = web
    ? /^[^\s.]+(\.[^\s.]+)+$/.test(url.hostname) || url.hostname === "localhost"
    : url.protocol === "mailto:"
      ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(decodeURIComponent(url.pathname))
      : /^\+?[0-9 ()-]{3,}$/.test(decodeURIComponent(url.pathname));
  return wellFormed
    ? { ok: true, message: t(M.valid), address }
    : { ok: false, message: t(M.invalid), address };
}
