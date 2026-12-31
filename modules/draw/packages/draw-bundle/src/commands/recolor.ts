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

// RECOLOR ARTWORK (Illustrator §18): the engine's `recolorArtwork` (engine ADR
// 1558). Every fill, stroke, gradient stop and appearance layer of the
// selection takes another colour, chosen one of four ways:
//   · HARMONY: a rule on the base colour, or on the one used most, turned by
//     `rotate`; black, white and greys stay unless `neutrals`;
//   · REDUCE: the `count` colours used most stand for the others;
//   · LIBRARY: the nearest swatch of a group, or of the document;
//   · MAP: named swatches become the colours or swatches named for them.
//
// Swatches are created, never edited, so other artwork keeps its colours, and
// a spot colour keeps its plate unless `spots`. One undo step.

import type {
  ArtworkColor,
  ArtworkColors,
  BundleHost,
  Disposable,
  RecolorSettings,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";
import {
  HARMONY_RULES,
  parseCssColor,
  rgbToHex,
} from "@paged-media/vector-geometry";

import { registerCommand } from "../command-registry";
import { hostHere } from "../open-document";
import { draw, sayRefused, selected } from "./drawing";

const M = defineMessages("draw.recolor", {
  recolor:
    "Color: Recolor artwork (harmony, reduce to N colors, library or a color map — one undo step)",
  recolorOptions: "Color: Recolor artwork…",
  action: "recolor the artwork",
});

export const RECOLOR_COMMAND_CATEGORY = "Color";
export const RECOLOR_ARTWORK_COMMAND_ID =
  "media.paged.draw.command.recolorArtwork";
export const RECOLOR_ARTWORK_OPTIONS_COMMAND_ID =
  "media.paged.draw.command.recolorArtworkOptions";
export const RECOLOR_COMMAND_IDS = [
  RECOLOR_ARTWORK_COMMAND_ID,
  RECOLOR_ARTWORK_OPTIONS_COMMAND_ID,
] as const;

/** The panels (ids here so the commands raise them without React). */
export const RECOLOR_PANEL_ID = "media.paged.draw.panel.recolorArtwork";

export type { ArtworkColor, ArtworkColors, RecolorSettings };
export type RecolorWay = NonNullable<RecolorSettings["way"]>;

export const RECOLOR_WAYS: readonly RecolorWay[] = [
  "harmony",
  "reduce",
  "library",
  "map",
];

/** `text` as `#rrggbb`: a hex or CSS colour; null for anything else. */
export function hexOf(text: unknown): string | null {
  const rgb = typeof text === "string" ? parseCssColor(text) : null;
  return rgb ? rgbToHex(rgb) : null;
}

/** The settings a typed call names: `map` is a record or a list of rows, and a
 *  colour may be a CSS one. */
export function recolorSettingsFrom(payload: unknown): RecolorSettings {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<
    string,
    unknown
  >;
  const finite = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const rows: [unknown, unknown][] = Array.isArray(p.map)
    ? (p.map as { from?: unknown; to?: unknown }[]).map((r) => [r?.from, r?.to])
    : Object.entries((p.map ?? {}) as Record<string, unknown>);
  const map = rows.flatMap(([from, to]) =>
    typeof from === "string" && typeof to === "string"
      ? [{ from, to: hexOf(to) ?? to }]
      : [],
  );
  const way = RECOLOR_WAYS.find((w) => w === p.mode);
  const rule = HARMONY_RULES.find((r) => r === p.rule);
  const base = hexOf(p.base);
  const rotate = finite(p.rotate);
  const count = finite(p.count);
  const locked = Array.isArray(p.locked)
    ? p.locked.filter((r): r is string => typeof r === "string" && r !== "")
    : [];
  return {
    ...(way ? { way } : {}),
    ...(rule ? { rule } : {}),
    ...(base ? { base } : {}),
    ...(rotate === undefined ? {} : { rotate }),
    ...(count === undefined ? {} : { count: Math.max(1, Math.floor(count)) }),
    ...(typeof p.colorGroup === "string" && p.colorGroup
      ? { colorGroup: p.colorGroup }
      : {}),
    neutrals: p.recolorNeutrals === true,
    spots: p.convertSpots === true,
    map,
    locked,
  };
}

const NO_COLORS: ArtworkColors = { colors: [] };

/** The colours of the selection, the one used most first, and with `settings`
 *  what each would become. */
export async function artworkColors(
  host: BundleHost,
  settings?: RecolorSettings,
): Promise<ArtworkColors> {
  const items = host.selection.get();
  if (items.length === 0) return NO_COLORS;
  const answer = await host.document.lookup({
    kind: "artworkColors",
    items,
    ...(settings ? { settings } : {}),
  });
  return answer.kind === "artworkColors" ? answer.answer : NO_COLORS;
}

export interface RecolorOutcome {
  applied: boolean;
  /** How many colours took another one. */
  changed: number;
}

/** Recolour the selection: one undo step, or a notice that says why not. */
export async function recolorSelection(
  host: BundleHost,
  settings: RecolorSettings,
): Promise<RecolorOutcome> {
  host = hostHere(host);
  const label = RECOLOR_ARTWORK_COMMAND_ID;
  const items = selected(host, label);
  if (items.length === 0) return { applied: false, changed: 0 };
  const { colors } = await artworkColors(host, settings);
  const changed = colors.filter((c) => c.to != null).length;
  const done = await draw(host, {
    op: "recolorArtwork",
    args: { items, settings },
  });
  if (!done.done) {
    sayRefused(host, label, t(M.action), done.why);
    return { applied: false, changed: 0 };
  }
  if (changed === 0)
    host.log.info(`${label}: every color already is its target`);
  return { applied: changed > 0, changed };
}

export const applyRecolorArtwork = (
  host: BundleHost,
  payload?: unknown,
): Promise<RecolorOutcome> =>
  recolorSelection(host, recolorSettingsFrom(payload));

export function contributeRecolorCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: RECOLOR_ARTWORK_COMMAND_ID,
      title: M.recolor,
      category: RECOLOR_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyRecolorArtwork(host, payload).then(() => undefined),
    }),
    registerCommand(host, {
      id: RECOLOR_ARTWORK_OPTIONS_COMMAND_ID,
      title: M.recolorOptions,
      category: RECOLOR_COMMAND_CATEGORY,
      // With no panel door, the row degrades to the default recolour (a
      // complementary harmony) and says so.
      handler: async () => {
        if (host.supports("shell.openPanel@1")) {
          await host.shell.openPanel(RECOLOR_PANEL_ID);
          return;
        }
        host.log.info(
          `${RECOLOR_ARTWORK_OPTIONS_COMMAND_ID}: this host cannot raise the ` +
            "Recolor Artwork panel — applying the default (complementary) recolor",
        );
        await applyRecolorArtwork(host, {});
      },
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
