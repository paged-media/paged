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

// SYMBOLS — the commands (define, place, redefine, rename, reset transform,
// break link, delete, replace, symbol options). They run on the engine's
// symbols (engine ADR 1039, draw ADR 361): `symbols-engine.ts` maps each verb
// onto one wire op, one undo step. The library a document made before them
// carries becomes these when it opens (`older-documents.ts`).

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";

import {
  engineBreakSymbolLinks,
  engineDefineSymbol,
  engineDeleteSymbol,
  enginePlaceSymbol,
  engineRedefineSymbol,
  engineRenameSymbol,
  engineReplaceSymbol,
  engineResetSymbolTransforms,
  engineSymbolOptions,
  chooseSymbol,
  currentSymbol,
  readEngineSymbols,
} from "./symbols-engine";

import { registerCommand } from "../command-registry";
import { defineMessages } from "@paged-media/strings";
import { hostHere, isOnScreen } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.symbols", {
  define: "Symbols: Define symbol from selection",
  place: "Symbols: Place instance",
  redefine: "Symbols: Redefine from selection (rebuilds every instance)",
  breakLink: "Symbols: Break link (keep the artwork)",
  resetTransform: "Symbols: Reset transform (re-emit the definition in place)",
  rename: "Symbols: Rename symbol",
  delete: "Symbols: Delete symbol (the placed artwork stays)",
  replace: "Symbols: Replace symbol of the selected instances",
  options: "Symbols: Symbol options…",
});
export const SYMBOLS_COMMAND_CATEGORY = "Symbols";

export const DEFINE_SYMBOL_COMMAND_ID = "media.paged.draw.command.defineSymbol";
export const PLACE_SYMBOL_COMMAND_ID =
  "media.paged.draw.command.placeSymbolInstance";
export const REDEFINE_SYMBOL_COMMAND_ID =
  "media.paged.draw.command.redefineSymbol";
export const BREAK_SYMBOL_LINK_COMMAND_ID =
  "media.paged.draw.command.breakSymbolLink";
export const RESET_SYMBOL_TRANSFORM_COMMAND_ID =
  "media.paged.draw.command.resetSymbolTransform";
export const RENAME_SYMBOL_COMMAND_ID = "media.paged.draw.command.renameSymbol";
export const DELETE_SYMBOL_COMMAND_ID = "media.paged.draw.command.deleteSymbol";
/** WP6.8 (draw ADR 365) — Replace Symbol and Symbol Options, engine lane. */
export const REPLACE_SYMBOL_COMMAND_ID =
  "media.paged.draw.command.replaceSymbol";
export const SYMBOL_OPTIONS_COMMAND_ID =
  "media.paged.draw.command.symbolOptions";

/** The published binding Symbol Options… raises the panel's options
 *  section through (`shell.openPanel` takes a panel id and nothing else). */
export const BIND_SYMBOL_OPTIONS_FOCUS = "media.paged.draw.symbols.options";

/** The contributed command ids, in registration order. */
export const SYMBOLS_COMMAND_IDS = [
  DEFINE_SYMBOL_COMMAND_ID,
  PLACE_SYMBOL_COMMAND_ID,
  REDEFINE_SYMBOL_COMMAND_ID,
  BREAK_SYMBOL_LINK_COMMAND_ID,
  RESET_SYMBOL_TRANSFORM_COMMAND_ID,
  RENAME_SYMBOL_COMMAND_ID,
  DELETE_SYMBOL_COMMAND_ID,
  REPLACE_SYMBOL_COMMAND_ID,
  SYMBOL_OPTIONS_COMMAND_ID,
];

/** The nine-point registration grid (catalog §16.1), in reading order. */
export const SYMBOL_REGISTRATIONS = [
  "topLeft",
  "top",
  "topRight",
  "left",
  "center",
  "right",
  "bottomLeft",
  "bottom",
  "bottomRight",
] as const;

export type SymbolRegistration = (typeof SYMBOL_REGISTRATIONS)[number];

/** One symbol of the document. The engine keeps the artwork, and its
 *  registration point is the centre (engine ADR 1039). */
export interface SymbolDefinition {
  id: string;
  name: string;
  registration: SymbolRegistration;
}

// ------------------------------------------------------------- appliers

/** DEFINE — capture the selection into a NEW library symbol. The
 *  document is not touched (the selection is not converted), so this
 *  costs ZERO undo steps. Returns the symbol, or null on a refusal. */
export async function applyDefineSymbol(
  host: BundleHost,
  payload?: { name?: unknown; registration?: unknown },
): Promise<SymbolDefinition | null> {
  host = hostHere(host);
  const label = DEFINE_SYMBOL_COMMAND_ID;
  const name =
    typeof payload?.name === "string" && payload.name.trim().length > 0
      ? payload.name.trim()
      : null;
  const id = await engineDefineSymbol(host, label, name);
  return id ? engineDefinition(host, id) : null;
}

async function engineDefinition(
  host: BundleHost,
  id: string,
): Promise<SymbolDefinition | null> {
  const found = (await readEngineSymbols(host)).find((s) => s.id === id);
  if (!found) return null;
  return { id: found.id, name: found.name, registration: "center" };
}

/** PLACE — emit one instance of `symbolId`. The payload may carry a page
 *  point `{ x, y }` (default: the definition's capture origin) and a
 *  `pageId` (default: the active page). Returns the created leaves. */
export async function applyPlaceSymbolInstance(
  host: BundleHost,
  symbolId: unknown,
  payload?: { x?: unknown; y?: unknown; pageId?: unknown },
): Promise<ElementId[]> {
  const label = PLACE_SYMBOL_COMMAND_ID;
  if (typeof symbolId !== "string" || symbolId.length === 0) {
    host.log.warn(`${label}: no symbolId in the payload — no-op`);
    return [];
  }
  return enginePlaceSymbol(host, label, symbolId, payload ?? {});
}

/** RESET TRANSFORM — rebuild every selected instance from its unchanged
 *  definition, re-anchored at its CURRENT registration point. Whatever
 *  transform or edit the artwork picked up is discarded; the position
 *  survives. ONE undo step for every selected instance together. */
export async function applyResetSymbolTransform(
  host: BundleHost,
): Promise<number> {
  const label = RESET_SYMBOL_TRANSFORM_COMMAND_ID;
  return engineResetSymbolTransforms(host, label);
}

/** REDEFINE — re-capture `symbolId` from the selection (same id, name and
 *  registration), then REBUILD every instance in the document at its
 *  current position. Returns the new definition, or null on a refusal. */
export async function applyRedefineSymbol(
  host: BundleHost,
  symbolId: unknown,
): Promise<SymbolDefinition | null> {
  host = hostHere(host);
  const label = REDEFINE_SYMBOL_COMMAND_ID;
  if (typeof symbolId !== "string" || symbolId.length === 0) {
    host.log.warn(`${label}: no symbolId in the payload — no-op`);
    return null;
  }
  return (await engineRedefineSymbol(host, label, symbolId))
    ? engineDefinition(host, symbolId)
    : null;
}

/** BREAK LINK — drop the reference from every selected instance, keeping
 *  the artwork (and its group) exactly as it is. ONE batch ⇒ ONE undo
 *  step for the whole selection. */
export async function applyBreakSymbolLink(host: BundleHost): Promise<number> {
  const label = BREAK_SYMBOL_LINK_COMMAND_ID;
  return engineBreakSymbolLinks(host, label);
}

/** RENAME — library-only, because an instance leaf stores the id and
 *  nothing else. No document mutation, so NOTHING to undo. */
export async function applyRenameSymbol(
  host: BundleHost,
  symbolId: unknown,
  name: unknown,
): Promise<boolean> {
  const label = RENAME_SYMBOL_COMMAND_ID;
  if (typeof symbolId !== "string" || symbolId.length === 0) {
    host.log.warn(`${label}: no symbolId in the payload — no-op`);
    return false;
  }
  const next = typeof name === "string" ? name.trim() : "";
  if (next.length === 0) {
    host.log.warn(`${label}: no (non-empty) name in the payload — no-op`);
    return false;
  }
  return engineRenameSymbol(host, label, symbolId, next);
}

/** DELETE — unlink every instance FIRST (one batch, so no artwork is
 *  left pointing at a symbol that is gone), then drop it from the
 *  library. The artwork STAYS: deleting a symbol is not deleting a page. */
export async function applyDeleteSymbol(
  host: BundleHost,
  symbolId: unknown,
): Promise<boolean> {
  const label = DELETE_SYMBOL_COMMAND_ID;
  if (typeof symbolId !== "string" || symbolId.length === 0) {
    host.log.warn(`${label}: no symbolId in the payload — no-op`);
    return false;
  }
  return engineDeleteSymbol(host, label, symbolId);
}

// ------------------------------------------------------------- commands

const payloadOf = (payload: unknown): Record<string, unknown> =>
  payload && typeof payload === "object"
    ? (payload as Record<string, unknown>)
    : {};

/** Register the seven symbol commands. Payloads:
 *  define `{ name?, registration? }`, place `{ symbolId, x?, y?, pageId? }`,
 *  redefine/delete `{ symbolId }`, rename `{ symbolId, name }`,
 *  break link / reset transform — none. */
/** REPLACE SYMBOL (engine lane) — every selected instance draws
 *  `symbolId` (absent: the Symbols panel's chosen symbol) from now on,
 *  keeping its id, transform and overrides. One undo step. Answers how
 *  many instances changed. */
export async function applyReplaceSymbol(
  host: BundleHost,
  symbolId?: unknown,
  options: { keepTransforms?: boolean } = {},
): Promise<number> {
  host = hostHere(host);
  const label = "replaceSymbol";
  const id =
    typeof symbolId === "string" && symbolId.length > 0
      ? symbolId
      : (await currentSymbol(host))?.id;
  if (!id) {
    host.log.warn(`${label}: the document has no symbol`);
    return 0;
  }
  return engineReplaceSymbol(host, label, id, options);
}

/** SYMBOL OPTIONS — with values (`{ symbolId?, name?, nineSlice? }`,
 *  `nineSlice` `[left, top, right, bottom]` insets, `null` or `[]` to
 *  remove)
 *  it applies them in one undo step; bare (a menu row) it raises the
 *  Symbols panel at its options for the current symbol. */
export async function applySymbolOptions(
  host: BundleHost,
  payload: unknown,
): Promise<boolean> {
  host = hostHere(host);
  const label = "symbolOptions";
  const p = payloadOf(payload) as {
    symbolId?: unknown;
    name?: unknown;
    nineSlice?: unknown;
  };
  const symbol =
    typeof p.symbolId === "string" && p.symbolId.length > 0
      ? ((await readEngineSymbols(host)).find((s) => s.id === p.symbolId) ??
        null)
      : await currentSymbol(host);
  if (!symbol) {
    host.log.warn(`${label}: no such symbol`);
    return false;
  }
  // `[]` (the typed twin's "none") removes the guides, as `null` does.
  const nine =
    Array.isArray(p.nineSlice) && p.nineSlice.length === 0 ? null : p.nineSlice;
  const hasNine =
    nine === null ||
    (Array.isArray(nine) &&
      nine.length === 4 &&
      nine.every((v) => typeof v === "number" && Number.isFinite(v)));
  if (typeof p.name !== "string" && !hasNine) {
    chooseSymbol(host, symbol.id);
    // The panel is about the document on screen.
    if (!isOnScreen(host)) return false;
    if (!host.supports("shell.openPanel@1")) {
      host.log.info(
        `${label}: this host cannot raise a panel — pass { name, nineSlice } to apply options`,
      );
      return false;
    }
    const last = host.bindings.get(BIND_SYMBOL_OPTIONS_FOCUS) as
      { seq?: number } | undefined;
    host.bindings.publish(BIND_SYMBOL_OPTIONS_FOCUS, {
      symbolId: symbol.id,
      seq: (typeof last?.seq === "number" ? last.seq : 0) + 1,
    });
    host.shell.openPanel(SYMBOLS_PANEL_ID);
    return true;
  }
  return engineSymbolOptions(host, label, symbol.id, {
    ...(typeof p.name === "string" ? { name: p.name } : {}),
    ...(hasNine
      ? {
          nineSlice:
            nine === null ? null : (nine as [number, number, number, number]),
        }
      : {}),
  });
}

/** The Symbols panel's id (`../panels/symbols-panel.tsx` re-exports it). */
export const SYMBOLS_PANEL_ID = "media.paged.draw.panel.symbols";

export function contributeSymbolCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: DEFINE_SYMBOL_COMMAND_ID,
      title: M.define,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyDefineSymbol(host, payloadOf(payload)).then(() => undefined),
    }),
    registerCommand(host, {
      id: PLACE_SYMBOL_COMMAND_ID,
      title: M.place,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) => {
        const p = payloadOf(payload);
        return applyPlaceSymbolInstance(host, p.symbolId, p).then(
          () => undefined,
        );
      },
    }),
    registerCommand(host, {
      id: REDEFINE_SYMBOL_COMMAND_ID,
      title: M.redefine,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyRedefineSymbol(host, payloadOf(payload).symbolId).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: BREAK_SYMBOL_LINK_COMMAND_ID,
      title: M.breakLink,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: () => applyBreakSymbolLink(host).then(() => undefined),
    }),
    registerCommand(host, {
      id: RESET_SYMBOL_TRANSFORM_COMMAND_ID,
      title: M.resetTransform,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: () => applyResetSymbolTransform(host).then(() => undefined),
    }),
    registerCommand(host, {
      id: RENAME_SYMBOL_COMMAND_ID,
      title: M.rename,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) => {
        const p = payloadOf(payload);
        return applyRenameSymbol(host, p.symbolId, p.name).then(
          () => undefined,
        );
      },
    }),
    registerCommand(host, {
      id: DELETE_SYMBOL_COMMAND_ID,
      title: M.delete,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyDeleteSymbol(host, payloadOf(payload).symbolId).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: REPLACE_SYMBOL_COMMAND_ID,
      title: M.replace,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyReplaceSymbol(host, payloadOf(payload).symbolId).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: SYMBOL_OPTIONS_COMMAND_ID,
      title: M.options,
      category: SYMBOLS_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applySymbolOptions(host, payload).then(() => undefined),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
