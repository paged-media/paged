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

// The style the options panel edits, and what opens it there. The panel
// itself (style-options-panel.tsx) loads when it is opened.

import { formatAddress, parseAddress } from "@paged-media/plugin-sdk";
import {
  cockpitActionsOf,
  createValueStore,
  documentScoped,
  type EditorScope,
} from "@paged-media/shell";

export type StyleFamily =
  "paragraph" | "character" | "object" | "cell" | "table";

export const STYLE_OPTIONS_PANEL = "paged.style-options";

const FAMILIES: readonly StyleFamily[] = [
  "paragraph",
  "character",
  "object",
  "cell",
  "table",
];

/** The style the panel edits, per editor — shared so a style panel can
 *  open the options on ITS applied style. */
export const STYLE_OPTIONS_TARGET = documentScoped("styleOptionsTarget", () =>
  createValueStore<{ family: StyleFamily; selfId: string | null }>({
    family: "paragraph",
    selfId: null,
  }),
);

export function setStyleOptionsTarget(
  scope: EditorScope,
  family: StyleFamily,
  selfId: string | null,
): void {
  scope.get(STYLE_OPTIONS_TARGET).set({ family, selfId });
}

/** "Style Options…": point `scope`'s panel at a style and bring it up. */
export function openStyleOptions(
  scope: EditorScope,
  family: StyleFamily,
  selfId: string | null,
): void {
  setStyleOptionsTarget(scope, family, selfId);
  cockpitActionsOf(scope).openPanel?.(STYLE_OPTIONS_PANEL);
}

/** Extensions ADR 348 amendment 1 — a bundle's `openPanel` target: a
 *  style address points the panel at that style. False for any other. */
export function targetStyleOptions(
  scope: EditorScope,
  target: string,
): boolean {
  const parsed = parseAddress(target);
  if (parsed?.kind !== "style") return false;
  const family = parsed.family as StyleFamily;
  if (!FAMILIES.includes(family)) return false;
  setStyleOptionsTarget(scope, family, parsed.name);
  return true;
}

/** The ADR 131 address of a style. */
export function styleAddress(family: StyleFamily, selfId: string): string {
  return formatAddress({ kind: "style", family, name: selfId });
}
