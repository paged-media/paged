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

// Sheet ADR 525 — the document chart style, bundle side: what the layout
// document offers a chart (swatches with their display colour, paragraph
// and character styles, colour groups), and the translation of the object
// model's id-only values (`{ swatch: "Color/Brand" }`, a colour group id)
// into the references the engine stores (each swatch with its colour model
// and the sRGB the document shows it as). Every chart rule is Rust's
// (`sheet_chart::style`); this file only reads the document.

import type { BundleHost } from "@paged-media/plugin-api";

import type { ChartPalette, ChartRoleStyle, DocSwatch } from "./engine";
import { CHART_COLOR_ROLES, CHART_TEXT_ROLES } from "./engine";

/** The roles in panel order. */
export const CHART_ROLES: readonly string[] = [
  ...CHART_COLOR_ROLES,
  ...CHART_TEXT_ROLES,
];

/** A colour role (swatch only) vs a text role. */
export const isColorRole = (role: string): boolean =>
  (CHART_COLOR_ROLES as readonly string[]).includes(role);

/** One role as the object model reads and writes it: document ids. */
export interface RoleIds {
  swatch?: string;
  paragraphStyle?: string;
  characterStyle?: string;
}

/** The object model's chart-style value (the workbook default, or one
 *  chart's overrides). */
export interface ChartStyleIds {
  roles: Record<string, RoleIds>;
  seriesColorGroup?: string | null;
}

/** What the document offers a chart. */
export interface ChartStyleChoices {
  swatches: { id: string; name: string; rgbHex: string }[];
  paragraphStyles: { id: string; name: string }[];
  characterStyles: { id: string; name: string }[];
  colorGroups: { id: string; name: string; members: string[] }[];
}

/** The session doors this file reads through. */
export interface ChartStyleDocument {
  documentSwatchRef(id: string): Promise<DocSwatch | null>;
  documentStyleChoices(): Promise<{
    paragraphStyles: { id: string; name: string }[];
    swatches: { id: string; name: string; rgbHex: string }[];
  }>;
}

const shown = (name: string) => name.replace(/^\$ID\//, "");

/** The document's swatches, styles and colour groups (each list empty
 *  when the host cannot read it). */
export async function chartStyleChoices(
  host: Pick<BundleHost, "document" | "log">,
  doc: ChartStyleDocument,
): Promise<ChartStyleChoices> {
  const base = await doc.documentStyleChoices();
  const out: ChartStyleChoices = {
    swatches: base.swatches,
    paragraphStyles: base.paragraphStyles,
    characterStyles: [],
    colorGroups: [],
  };
  try {
    const cs = await host.document.collection<{
      selfId: string;
      name: string;
    }>("characterStyles");
    out.characterStyles = cs
      .filter((c) => !c.selfId.endsWith("[No character style]"))
      .map((c) => ({ id: c.selfId, name: shown(c.name) }));
  } catch (err) {
    host.log.debug("chartStyleChoices: character styles", err);
  }
  try {
    const groups = await host.document.collection<{
      selfId: string;
      name: string;
      members: string[];
    }>("colorGroups");
    out.colorGroups = groups.map((g) => ({
      id: g.selfId,
      name: shown(g.name),
      members: [...(g.members ?? [])],
    }));
  } catch (err) {
    host.log.debug("chartStyleChoices: color groups", err);
  }
  return out;
}

/** A colour group as series colours: its members in order, each read
 *  from the document. Null when the group is unknown or has no swatch the
 *  document can show. */
export async function colorGroupPalette(
  host: Pick<BundleHost, "document" | "log">,
  doc: ChartStyleDocument,
  groupId: string,
): Promise<ChartPalette | null> {
  let members: string[] = [];
  try {
    const groups = await host.document.collection<{
      selfId: string;
      members: string[];
    }>("colorGroups");
    members = [...(groups.find((g) => g.selfId === groupId)?.members ?? [])];
  } catch (err) {
    host.log.debug(`colorGroupPalette: ${groupId} unreadable`, err);
    return null;
  }
  const swatches: DocSwatch[] = [];
  for (const id of members) {
    const ref = await doc.documentSwatchRef(id);
    if (ref) swatches.push(ref);
  }
  return swatches.length > 0 ? { group: groupId, swatches } : null;
}

/** The ids of a stored style (what the object model reads). */
export function idsOf(
  roles: Record<string, ChartRoleStyle> | undefined,
  palette: ChartPalette | null | undefined,
): ChartStyleIds {
  const out: ChartStyleIds = { roles: {} };
  for (const [role, r] of Object.entries(roles ?? {})) {
    const ids: RoleIds = {};
    if (r.swatch?.id) ids.swatch = r.swatch.id;
    if (r.paragraphStyle) ids.paragraphStyle = r.paragraphStyle;
    if (r.characterStyle) ids.characterStyle = r.characterStyle;
    if (Object.keys(ids).length > 0) out.roles[role] = ids;
  }
  out.seriesColorGroup = palette?.group ?? null;
  return out;
}
