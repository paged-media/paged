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

// The page's language, in this order:
//
//   1. `?locale=` in the URL (a link, a test);
//   2. the user's own choice, kept under `paged.locale` in the page's
//      storage, when there is one;
//   3. the browser's languages (`navigator.languages`, most wanted first),
//      the first one the editor ships a catalogue for, or English when
//      English comes before any of those;
//   4. English.
//
// A locale named by the URL or by the stored choice is taken as given (a
// host may serve its catalogue beside the app); the browser's languages
// only ever pick a catalogue the editor ships.
//
// The page starts in that language (`startInLocale`): a language other
// than English loads its catalogue before the editor mounts, so the first
// paint is in that language. The catalogues are not part of the page's
// first load: each package registers a loader (`defineTranslationsLoader`)
// and `loadLocale` awaits them all.

import {
  createEditorScope,
  setEditorStorage,
  storedSetting,
  TEXT_CODEC,
  type StorageAdapter,
} from "@paged-media/shell";
import { loadLocale, type Strings } from "@paged-media/strings";

/** The user's language choice, in the page's storage. */
export const LOCALE_KEY = "paged.locale";

const TAG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;
const isEnglish = (tag: string) => /^en(-|$)/i.test(tag);

/** The choice as its tag (`de`); a value that is no language tag is no
 *  choice. */
export const LOCALE_SETTING = storedSetting<string>(
  LOCALE_KEY,
  "",
  (tag) => typeof tag === "string" && TAG.test(tag),
  { codec: TEXT_CODEC },
);

export interface LocaleSources {
  /** The URL's query string. */
  search: string;
  /** The page's storage (read, never written here); a blocked one reads
   *  as no choice. */
  storage: StorageAdapter | null;
  /** The browser's languages, most wanted first. */
  languages: readonly string[];
  /** The languages the editor ships a catalogue for (`de`). */
  shipped: readonly string[];
}

/** The locale the page starts in, and where it came from. */
export function chooseLocale(sources: LocaleSources): {
  locale: string;
  from: "url" | "choice" | "browser" | "default";
} {
  const fromUrl = new URLSearchParams(sources.search).get("locale");
  if (fromUrl && TAG.test(fromUrl)) return { locale: fromUrl, from: "url" };
  const chosen = storedLocale(sources.storage);
  if (chosen) return { locale: chosen, from: "choice" };
  const shipped = new Set(sources.shipped.map((l) => l.toLowerCase()));
  for (const tag of sources.languages) {
    if (!TAG.test(tag)) continue;
    if (isEnglish(tag)) return { locale: tag, from: "browser" };
    const lower = tag.toLowerCase();
    if (shipped.has(lower) || shipped.has(lower.split("-")[0]!))
      return { locale: tag, from: "browser" };
  }
  return { locale: "en", from: "default" };
}

/** The stored choice. The language is chosen before any editor mounts,
 *  so the setting is read over `storage` alone. Storage blocked: no choice
 *  was kept. */
function storedLocale(storage: LocaleSources["storage"]): string | null {
  if (!storage) return null;
  const page = createEditorScope();
  setEditorStorage(page, storage);
  return LOCALE_SETTING.peek(page) ?? null;
}

/** Does `locale` need a catalogue (anything but English)? */
export function needsCatalogue(locale: string): boolean {
  return !isEnglish(locale);
}

/**
 * Starts the page's editor in its language: `chooseLocale` picks it, and a
 * language other than English has every package's catalogue of it loaded
 * (`loadLocale`) before `mount` runs, so nothing shows in English first.
 * A catalogue that does not load leaves the English in place and says why
 * (`problem`). English mounts at once, in the caller's turn, with no
 * catalogue to wait for.
 */
export function startInLocale(
  sources: LocaleSources,
  mount: (strings?: Strings) => void,
): Promise<{ locale: string; problem: string | null }> {
  const { locale } = chooseLocale(sources);
  if (!needsCatalogue(locale)) {
    mount();
    return Promise.resolve({ locale, problem: null });
  }
  return loadLocale(locale).then(({ strings, problem }) => {
    mount(strings);
    return { locale, problem };
  });
}
