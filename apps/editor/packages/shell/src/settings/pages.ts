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

// The bodies of the Settings pages. The directory (directory.ts) says
// which pages there are and what each lists; a page's body is the
// component its owner registers: the shell's own pages (./pages/), and
// the app's for the settings it owns (the interface language, the undo
// history, the models). A page nobody registered shows its settings as
// plain rows with their values (GenericPage in SettingsDialog.tsx).

import { createElement, type ComponentType, type ReactElement } from "react";

import type { SettingsPageId } from "./directory";

const PAGES = new Map<SettingsPageId, ComponentType>();

/** Register the body of a Settings page (once, at module scope). */
export function registerSettingsPage(
  page: SettingsPageId,
  body: ComponentType,
): void {
  PAGES.set(page, body);
}

/** The registered body of `page`, if any. */
export function settingsPageBody(
  page: SettingsPageId,
): ComponentType | undefined {
  return PAGES.get(page);
}

/** `page`'s registered body as an element (null: none registered). The
 *  component is a module-level registration, never one made in render. */
export function settingsPageElement(page: SettingsPageId): ReactElement | null {
  const body = PAGES.get(page);
  return body ? createElement(body) : null;
}
