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

// Which built-in panels a production editor registers (editor ADR 207,
// amendment of 2026-12-17; ADR 1248, DL-D6 and the E6 row). Two kinds are
// for development only:
//
//   · developer panels (`devOnly`): the REPL, the schema demos, the data
//     suite's seams. They were hidden from the Window menu alone, so the
//     command palette, `openPanel` and a restored layout still reached them;
//   · panels with no engine behind them (`unbacked`): a concept or a
//     "coming soon" card. A feature without engine support is omitted in
//     production, not shown as a stub.
//
// Gated at REGISTRATION: a panel that is not registered has no palette
// command, `openPanel` ignores its id, and the dock drops it from a
// restored layout. A mode's slots and the panel rail lose it too, so no
// slot reads "This panel is unavailable".
//
// And by PROFILE (the brief's §23, "only a permitted development profile
// may load these tools"): a restricted session (a filler or a viewer, the
// template and view presets) never registers them, even in a development
// build and even when its profile names one, and a profile can switch them
// off with the feature `panels:development`. Where they are registered,
// PanelHost labels each developer panel "Development only".

import type {
  ModeContribution,
  PanelContribution,
  ResolvedProfile,
} from "@paged-media/shell";

import { DEVELOPMENT_PANELS } from "../app/build-flags";
import { debugFlag } from "../app/debug-flags";

/** Whether a panel is for development only. */
export function isDevelopmentPanel(
  panel: Pick<PanelContribution, "devOnly" | "unbacked">,
): boolean {
  return panel.devOnly === true || panel.unbacked === true;
}

/** The feature that switches the development panels off for a profile. */
export const DEVELOPMENT_PANELS_FEATURE = "panels:development";

/** Whether a profile may load the development panels: not a restricted
 *  session (a filler or a viewer), and not one that switches them off. */
export function profileAllowsDevelopmentPanels(
  profile: Pick<ResolvedProfile, "role" | "features">,
): boolean {
  if (profile.role === "filler" || profile.role === "viewer") return false;
  return profile.features[DEVELOPMENT_PANELS_FEATURE] !== false;
}

/** Whether an editor registers the development panels: the page entry of a
 *  development build, or a page that asks with `?debug=panels`, under a
 *  profile that permits them. Never an embedded editor (`devTools` false). */
export function registersDevelopmentPanels(
  devTools: boolean,
  profile?: Pick<ResolvedProfile, "role" | "features">,
): boolean {
  if (profile && !profileAllowsDevelopmentPanels(profile)) return false;
  return devTools && (DEVELOPMENT_PANELS || debugFlag("panels"));
}

/** The surfaces without the development panels, unless `keep`: the panels
 *  themselves, the mode slots that name them, and the rail's launchers. */
export function withoutDevelopmentPanels<
  P extends Pick<PanelContribution, "id" | "devOnly" | "unbacked">,
  R extends { panelId: string },
>(
  source: {
    panels: readonly P[];
    modes: readonly ModeContribution[];
    panelRail: readonly R[];
  },
  keep: boolean,
): { panels: P[]; modes: ModeContribution[]; panelRail: R[] } {
  if (keep)
    return {
      panels: [...source.panels],
      modes: [...source.modes],
      panelRail: [...source.panelRail],
    };
  const dropped = new Set(
    source.panels.filter(isDevelopmentPanel).map((p) => p.id),
  );
  const canvasPanel = (slot: string | undefined) =>
    slot?.startsWith("panel:") ? slot.slice("panel:".length) : null;
  const modes = source.modes.map((mode) => {
    const slots = mode.slots;
    if (!slots) return mode;
    const tabs = slots.tabs?.filter((id) => !dropped.has(id));
    const drops =
      (slots.inspector !== undefined && dropped.has(slots.inspector)) ||
      dropped.has(canvasPanel(slots.canvas) ?? "") ||
      (tabs !== undefined && tabs.length !== slots.tabs?.length);
    if (!drops) return mode;
    // A mode is an object with getters (its title follows the locale):
    // keep them, and replace only the slots.
    const next = Object.create(
      Object.getPrototypeOf(mode) as object,
      Object.getOwnPropertyDescriptors(mode),
    ) as ModeContribution;
    const { inspector, canvas, ...rest } = slots;
    Object.defineProperty(next, "slots", {
      value: {
        ...rest,
        ...(tabs !== undefined ? { tabs } : {}),
        ...(inspector !== undefined && !dropped.has(inspector)
          ? { inspector }
          : {}),
        ...(canvas !== undefined && !dropped.has(canvasPanel(canvas) ?? "")
          ? { canvas }
          : {}),
      },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return next;
  });
  return {
    panels: source.panels.filter((p) => !dropped.has(p.id)),
    modes,
    panelRail: source.panelRail.filter((r) => !dropped.has(r.panelId)),
  };
}
