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

// BRUSHES AND WIDTH PROFILES (WP6.4, draw ADR 366) — live stroke styles: a
// path keeps its anchors and its stroke is drawn as artwork along it, wider
// and narrower as its width profile says (engine ADR 1053). The brushes and
// profiles there are, and what a stroke makes of one, are the engine's
// (engine ADR 1561): the lookup `brushes`, and the operations `applyBrush`,
// `removeBrush`, `applyWidthProfile` and `saveBrush`. The commands here put
// the selection to them.

import type {
  BrushInfo,
  BrushLibrary,
  BrushSettings,
  BrushType,
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
} from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { hostHere } from "../open-document";
import { oneBatchFor } from "./batch-handles";
import { draw, failed } from "./drawing";

const M = defineMessages("draw.brushes", {
  applyBrush: "Apply a brush to the selection's stroke",
  removeBrush: "Remove the brush from the selection's stroke",
  brushOptions: "Brush options",
  brushes: "Brushes",
  newBrush: "New brush from the selection",
  applyWidthProfile: "Apply a width profile to the selection's stroke",
  basic: "Basic",
  artistic: "Artistic",
  decorative: "Decorative",
  document: "Document brushes",
  tapered: "Tapered",
  taperedThin: "Tapered, thin",
  swash: "Swash",
  diamonds: "Diamonds",
  dashes: "Dashes",
  beads: "Beads",
  dots: "Dots",
  confetti: "Confetti",
  roundBristle: "Round bristle",
  flatFan: "Flat fan",
});

export const BRUSH_MESSAGES = M;

export const BRUSHES_PANEL_ID = "media.paged.draw.panel.brushes";
export const APPLY_BRUSH_COMMAND_ID = "media.paged.draw.command.applyBrush";
export const REMOVE_BRUSH_COMMAND_ID = "media.paged.draw.command.removeBrush";
export const BRUSH_OPTIONS_COMMAND_ID = "media.paged.draw.command.brushOptions";
export const BRUSHES_COMMAND_ID = "media.paged.draw.command.brushes";
export const NEW_BRUSH_COMMAND_ID = "media.paged.draw.command.newBrush";
export const APPLY_WIDTH_PROFILE_COMMAND_ID =
  "media.paged.draw.command.applyWidthProfile";
export const BRUSH_COMMAND_IDS = [
  APPLY_BRUSH_COMMAND_ID,
  REMOVE_BRUSH_COMMAND_ID,
  BRUSH_OPTIONS_COMMAND_ID,
  BRUSHES_COMMAND_ID,
  NEW_BRUSH_COMMAND_ID,
  APPLY_WIDTH_PROFILE_COMMAND_ID,
] as const;
export const BRUSH_COMMAND_CATEGORY = "Path";

/** A brush's settings, every one of them. */
export type BrushOptions = Required<BrushSettings>;

/** The options' ranges — the engine's (it clamps the same). */
export const BRUSH_OPTION_RANGES: Record<
  keyof Omit<BrushOptions, "flipAlong" | "flipAcross">,
  readonly [number, number]
> = {
  scalePct: [1, 10_000],
  spacingPct: [1, 10_000],
  scatterPct: [0, 10_000],
  rotateDeg: [-360, 360],
  rotateVariationDeg: [0, 180],
  sizeMinPct: [0, 100],
  tileAspect: [0.01, 100],
  bristles: [1, 200],
  bristleThicknessPct: [0.1, 100],
  seed: [0, 4_294_967_295],
};

const FLIPS = ["flipAlong", "flipAcross"] as const;

/** The built-in libraries, by id, in panel order. */
export const BRUSH_LIBRARIES: readonly { id: string; name: string }[] = [
  { id: "basic", name: M.basic },
  { id: "artistic", name: M.artistic },
  { id: "decorative", name: M.decorative },
];

/** What the program calls its own brushes. */
const BUILT_IN: Readonly<Record<string, string>> = {
  tapered: M.tapered,
  taperedThin: M.taperedThin,
  dots: M.dots,
  diamonds: M.diamonds,
  roundBristle: M.roundBristle,
  flatFan: M.flatFan,
  swash: M.swash,
  confetti: M.confetti,
  dashes: M.dashes,
  beads: M.beads,
};

/** The name of a brush: a message of the program's, or what the user called
 *  it. */
export const brushName = (b: BrushInfo): string =>
  (b.library === "document" ? undefined : BUILT_IN[b.id]) ?? b.name;

/** The page items a stroke style takes (the engine's object stacks). */
export function takesStrokeStyle(id: ElementId): boolean {
  return (
    id.kind === "polygon" ||
    id.kind === "rectangle" ||
    id.kind === "oval" ||
    id.kind === "textFrame"
  );
}

/** One wire entry of an effect stack (`EffectEntrySpec`), as far as this
 *  module reads and writes it. */
export type StackEntry = { kind: string; enabled?: boolean } & Record<
  string,
  unknown
>;

/** What a stroke-style command reads of an item. */
export interface StrokeRead {
  stack: StackEntry[];
  weight: number;
  strokes: boolean;
}

/** `id`'s object stack, stroke weight and whether it strokes at all. */
export async function readStroke(
  host: BundleHost,
  id: ElementId,
): Promise<StrokeRead> {
  const out: StrokeRead = { stack: [], weight: 1, strokes: false };
  const props = await host.document.elementProperties(id).catch(() => null);
  for (const e of props?.entries ?? []) {
    const v = e.value as { type?: string; value?: unknown } | null | undefined;
    if (!v) continue;
    if (e.path === "frameEffectStack" && v.type === "effectStack") {
      const entries = (v.value as { entries?: unknown } | null)?.entries;
      if (Array.isArray(entries)) out.stack = entries as StackEntry[];
    } else if (e.path === "frameStrokeWeight" && v.type === "length") {
      if (typeof v.value === "number" && v.value > 0) out.weight = v.value;
    } else if (e.path === "frameStrokeColor" && v.type === "colorRef") {
      out.strokes =
        typeof v.value === "string" &&
        v.value !== "Swatch/None" &&
        v.value !== "n";
    }
  }
  return out;
}

/** The brushes and width profiles there are: the program's and the
 *  document's. */
export async function brushLibrary(host: BundleHost): Promise<BrushLibrary> {
  const answer = await host.document.lookup({ kind: "brushes" });
  return answer.kind === "brushes"
    ? answer.answer
    : { brushes: [], widthProfiles: [] };
}

/** The settings a payload names, by themselves or under `options`. */
export function brushSettingsOf(payload: unknown): BrushSettings {
  const p = (payload ?? {}) as Record<string, unknown>;
  const from = (p.options ?? p) as Record<string, unknown>;
  const keys = [...Object.keys(BRUSH_OPTION_RANGES), ...FLIPS];
  const given = keys.filter((key) => from[key] !== undefined);
  return Object.fromEntries(given.map((key) => [key, from[key]]));
}

/** The selection's items that take a stroke style; refuses an empty one. */
function targets(host: BundleHost): ElementId[] {
  const ids = host.selection.get().filter(takesStrokeStyle);
  if (ids.length === 0)
    failed("select a path, rectangle, ellipse or text frame with a stroke");
  return ids;
}

/** Apply `mutation`; answers how many items it changed. */
async function change(host: BundleHost, mutation: Mutation): Promise<number> {
  const done = await draw(host, mutation);
  return done.done ? done.changed.length : failed(done.why);
}

/** Draw the selection's stroke with brush `payload.brush`, `payload.options`
 *  over its own. */
export async function applyBrush(
  host: BundleHost,
  payload: unknown,
): Promise<{ applied: number }> {
  host = hostHere(host);
  const { brush, options } = (payload ?? {}) as Record<string, unknown>;
  if (typeof brush !== "string" || !brush)
    return failed("name a brush (`brush`)");
  const settings = brushSettingsOf({ options: options ?? {} });
  const args = { items: targets(host), brush, settings };
  return { applied: await change(host, { op: "applyBrush", args }) };
}

/** Take the brush off the selection's stroke (Illustrator's Remove Brush
 *  Stroke): the stroke is drawn plain again. */
export async function removeBrush(
  host: BundleHost,
): Promise<{ removed: number }> {
  host = hostHere(host);
  const args = { items: targets(host) };
  return { removed: await change(host, { op: "removeBrush", args }) };
}

/** Change the options of the brush each selected item carries (Brush
 *  Options); items without a brush are left alone. */
export async function setBrushOptions(
  host: BundleHost,
  payload: unknown,
): Promise<{ changed: number }> {
  host = hostHere(host);
  const args = { items: targets(host), settings: brushSettingsOf(payload) };
  return { changed: await change(host, { op: "applyBrush", args }) };
}

/** Give the selection's stroke a live width profile: `payload.profile` (one of
 *  the library) or `payload.points`; the uniform profile takes it off. */
export async function applyWidthProfileStyle(
  host: BundleHost,
  payload: unknown,
): Promise<{ applied: number }> {
  host = hostHere(host);
  const p = (payload ?? {}) as { profile?: unknown; points?: unknown };
  const items = targets(host);
  const of =
    typeof p.profile === "string" && p.profile
      ? { profile: p.profile }
      : Array.isArray(p.points)
        ? { points: p.points as [number, number][] }
        : failed("name a width profile (`profile`) or give its `points`");
  const args = { items, ...of };
  return { applied: await change(host, { op: "applyWidthProfile", args }) };
}

/** Direct Layout 24.13 — the Brushes panel's pending stroke, written
 *  together: a brush (with `options` over its own) or, without one, new
 *  options for the brush the stroke has, and a width profile. One undo step. */
export async function applyStrokeStyle(
  host: BundleHost,
  payload: {
    brush?: string | null;
    options?: BrushSettings | null;
    profile?: string | null;
  },
): Promise<{ applied: number }> {
  host = hostHere(host);
  const { brush, options, profile } = payload;
  const items = targets(host);
  const settings = options ?? undefined;
  const ops: Mutation[] = [];
  if (profile) ops.push({ op: "applyWidthProfile", args: { items, profile } });
  if (brush) ops.push({ op: "applyBrush", args: { items, brush, settings } });
  else if (settings) ops.push({ op: "applyBrush", args: { items, settings } });
  if (ops.length === 0) return { applied: 0 };
  return { applied: await change(host, oneBatchFor(ops)) };
}

/** Make a brush of the document from the first selected item's outline: its
 *  box becomes the box of the brush. */
export async function newBrushFromSelection(
  host: BundleHost,
  payload: unknown,
): Promise<{ brush: string }> {
  host = hostHere(host);
  const p = (payload ?? {}) as { type?: BrushType; name?: unknown };
  const from = host.selection.get().find(takesStrokeStyle);
  if (!from) return failed("select the artwork the brush is made of");
  const ids = async () =>
    (await brushLibrary(host)).brushes.map((brush) => brush.id);
  const before = new Set(await ids());
  const name = typeof p.name === "string" ? p.name : undefined;
  const args = { from, type: p.type ?? "art", name };
  const done = await draw(host, { op: "saveBrush", args });
  if (!done.done) return failed(done.why);
  const brush = (await ids()).find((id) => !before.has(id));
  return brush ? { brush } : failed("the brush was not kept");
}

/** Register the brush commands. `raise` opens the Brushes panel (the
 *  bare Brush Options and Brushes rows); without it those rows say so. */
export function contributeBrushCommands(host: BundleHost): Disposable {
  const raise = async (): Promise<boolean> => {
    if (!host.supports("shell.openPanel@1")) return false;
    await host.shell.openPanel(BRUSHES_PANEL_ID);
    return true;
  };
  const disposers = [
    registerCommand(host, {
      id: APPLY_BRUSH_COMMAND_ID,
      title: M.applyBrush,
      category: BRUSH_COMMAND_CATEGORY,
      // Run bare (a palette row, a payload-free invoke) it names no brush
      // and says so; the Brushes panel is where a brush is picked.
      handler: async (_paged, payload) => {
        if (payload === undefined) {
          host.log.info(
            `${APPLY_BRUSH_COMMAND_ID}: name a brush (\`brush\`) — the Brushes panel picks one`,
          );
          return undefined;
        }
        return applyBrush(host, payload);
      },
    }),
    registerCommand(host, {
      id: REMOVE_BRUSH_COMMAND_ID,
      title: M.removeBrush,
      category: BRUSH_COMMAND_CATEGORY,
      // Run bare (the menu row) on a selection without a brush it says so
      // and changes nothing; a payload (a script, the typed twin) gets
      // the refusal.
      handler: async (_paged, payload) => {
        try {
          return await removeBrush(host);
        } catch (err) {
          if (payload !== undefined) throw err;
          host.log.info(`${REMOVE_BRUSH_COMMAND_ID}: ${String(err)}`);
          return undefined;
        }
      },
    }),
    registerCommand(host, {
      id: BRUSH_OPTIONS_COMMAND_ID,
      title: M.brushOptions,
      category: BRUSH_COMMAND_CATEGORY,
      handler: async (_paged, payload) => {
        if (payload !== undefined) return setBrushOptions(host, payload);
        if (await raise()) return undefined;
        return failed(
          "this host cannot raise the Brushes panel; pass the options",
        );
      },
    }),
    registerCommand(host, {
      id: BRUSHES_COMMAND_ID,
      title: M.brushes,
      category: BRUSH_COMMAND_CATEGORY,
      handler: async () => {
        if (await raise()) return undefined;
        host.log.info(
          `${BRUSHES_COMMAND_ID}: this host cannot raise the Brushes panel`,
        );
        return undefined;
      },
    }),
    registerCommand(host, {
      id: NEW_BRUSH_COMMAND_ID,
      title: M.newBrush,
      category: BRUSH_COMMAND_CATEGORY,
      // Run bare (the menu row) an Art brush of the selection; what it
      // cannot make a brush of is said, not thrown.
      handler: async (_paged, payload) => {
        try {
          return await newBrushFromSelection(host, payload);
        } catch (err) {
          if (payload !== undefined) throw err;
          host.log.info(`${NEW_BRUSH_COMMAND_ID}: ${String(err)}`);
          return undefined;
        }
      },
    }),
    registerCommand(host, {
      id: APPLY_WIDTH_PROFILE_COMMAND_ID,
      title: M.applyWidthProfile,
      category: BRUSH_COMMAND_CATEGORY,
      handler: async (_paged, payload) => {
        if (payload === undefined) {
          host.log.info(
            `${APPLY_WIDTH_PROFILE_COMMAND_ID}: name a width profile (\`profile\`) or give its \`points\``,
          );
          return undefined;
        }
        return applyWidthProfileStyle(host, payload);
      },
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
