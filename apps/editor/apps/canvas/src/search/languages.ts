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

// The languages search finds a word in. A command is found by its words in
// English and in every language the editor ships (MN-2's old menu paths,
// the reuse keywords: editor ADR 1218), but a language's catalogue loads
// only when something needs it: the editor's own language before its first
// paint, the others when search first asks. Until they are in, search finds
// the words of the languages already loaded.

import {
  BUILT_IN_LOCALES,
  createStrings,
  loadTranslations,
  shippedLocales,
  type Strings,
} from "@paged-media/strings";

/** English and every shipped language whose catalogue is in. */
export function searchLanguages(): Strings[] {
  return [
    createStrings("en"),
    ...Object.keys(BUILT_IN_LOCALES).map((locale) =>
      createStrings(locale, BUILT_IN_LOCALES[locale]),
    ),
  ];
}

/** Loads the shipped languages not in yet; settles when every one has
 *  loaded or failed (a failed one stays out of search). */
export function loadSearchLanguages(): Promise<void> {
  return Promise.all(
    shippedLocales().map((locale) => loadTranslations(locale)),
  ).then(() => undefined);
}
