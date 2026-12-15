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

// The app's identity is a stored-data contract (docs/adr/PM-0024). The
// editor keeps its document library and recovery journal in OPFS, file
// handles in IndexedDB and its settings in localStorage, all keyed by the
// page's origin, inside the profile Electron names after the product. The
// bundle identifier is what macOS keys the app's updates and permissions by.
// Changing any of these values strands every user's documents and settings
// in a profile or origin the app no longer opens. test/identity.test.ts pins
// them.

/** The privileged scheme the editor is served from. */
export const SCHEME = "app";
/** The host under the scheme. */
export const HOST = "paged";
/** The editor's origin: what OPFS, IndexedDB and localStorage are keyed by. */
export const ORIGIN = `${SCHEME}://${HOST}`;
/** The product name: the app bundle, the menu and the profile directory. */
export const PRODUCT_NAME = "Paged";
/** The macOS bundle identifier. */
export const APP_BUNDLE_ID = "media.paged.paged";
/** The profile directory of a development run (`bun run start`), so a
 *  checkout never writes into an installed app's documents. */
export const DEV_PROFILE_NAME = "Paged Development";
/** The repository whose GitHub releases carry the app and its updates. */
export const REPOSITORY = "paged-media/paged";

/** Whether `url` is the editor's. Compared by scheme and host: Node's URL
 *  gives every non-special scheme an opaque origin (`"null"`), so
 *  `new URL("app://paged/").origin` never equals ORIGIN, although Chromium
 *  treats the registered standard scheme as a real origin. */
export function isEditorUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      u.protocol === `${SCHEME}:` &&
      u.host === HOST &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}
