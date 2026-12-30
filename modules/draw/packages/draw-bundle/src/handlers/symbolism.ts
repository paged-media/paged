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

// THE SYMBOLISM TOOLS — the Symbol Sprayer, Shifter, Scruncher, Sizer,
// Spinner, Stainer and Screener (WP6.8, draw ADR 365): one host-routed
// shim, the kind fixed per tool and the brush read from the tool's own
// options (Illustrator's Symbolism Tools Options: double-click the rail
// slot). The gesture records where the brush goes; what that does to the
// instances, in the preview and on release, is the engine's.
//
//   hover  → the brush circle follows the pointer
//   press  → the stroke begins, over the selected instances or every one
//            of the page; while the button is held a DWELL timer rests
//            the brush for the tools that act in place (Sprayer, Scruncher,
//            Sizer, Stainer, Screener). Alt is Illustrator's inverse: the
//            Sprayer removes what it sweeps, the Scruncher pushes, the
//            Sizer shrinks, the Stainer and Screener take their effect off
//   drag   → the changed and new instances' boxes with the brush
//   release→ one operation (`commands/symbolism.ts`): one undo step
//   Escape → nothing is written
//
// The tools act on the engine's instances (`document.symbols@1`).

import type {
  BundleHost,
  CanvasPointerEvent,
  GestureHandler,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import {
  draw,
  plannedOutlines,
  outlineShapes,
  sayRefused,
} from "../commands/drawing";
import {
  symbolismMutation,
  symbolismOptionsOf,
  type SymbolismStroke,
  type SymbolismToolKind,
} from "../commands/symbolism";
import { currentSymbol, instancesIn } from "../commands/symbols-engine";
import { hostHere } from "../open-document";
import { createToolOptionsReader, SYMBOLISM_OPTIONS } from "../tool-options";
import { ellipseShape } from "./preview-shapes";
import { serial } from "./serial";

const M = defineMessages("draw.symbolism", { spray: "place the symbols" });

/** The dwell step interval (ms). */
export const SYMBOLISM_DWELL_MS = 80;

const DWELLS: ReadonlySet<SymbolismToolKind> = new Set([
  "sprayer",
  "scruncher",
  "sizer",
  "stainer",
  "screener",
]);

export function createSymbolismHandler(
  host: BundleHost,
  kind: SymbolismToolKind,
  hooks: {
    onCommit?: (applied: boolean) => void;
    /** The dwell interval (ms); 0 turns the dwell off (specs). */
    dwellMs?: number;
  } = {},
): GestureHandler {
  const dwellMs = hooks.dwellMs ?? SYMBOLISM_DWELL_MS;
  const reader = createToolOptionsReader(SYMBOLISM_OPTIONS[kind]);
  const queue = serial(host, `symbolism ${kind}`);
  let stroke: SymbolismStroke | null = null;
  let options = symbolismOptionsOf(kind, reader);
  /** How much of the line is drawn; only the newest is. */
  let drawn = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** The document of the last press, and whether the tool was put away
   *  since: a stroke the queue is still at work on lands in its own
   *  document, and draws and dwells no more. */
  let here = host;
  let away = false;

  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  const reset = () => {
    stopTimer();
    stroke = null;
    drawn = 0;
    host.overlay.setToolPreviews(null);
  };

  const brushAt = (page: string, at: [number, number]) => {
    const d = reader.number("diameter");
    return ellipseShape(page, at, d / 2, d / 2);
  };

  const preview = async () => {
    if (!stroke || away || stroke.line.length === drawn) return;
    const { page, line, alt } = stroke;
    drawn = line.length;
    const asked = symbolismMutation(kind, options, stroke);
    const outlines = asked ? await plannedOutlines(here, asked, page) : [];
    if (!stroke || away) return;
    // What goes is drawn solid.
    const goes = kind === "sprayer" && alt;
    host.overlay.setToolPreviews([
      ...outlines.flatMap((o) => outlineShapes(page, o, !goes)),
      brushAt(page, line[line.length - 1]!),
    ]);
  };

  const commit = async () => {
    const asked = stroke && symbolismMutation(kind, options, stroke);
    reset();
    if (!asked) return;
    const done = await draw(here, asked);
    if (!done.done) {
      // A brush over no instance is no mistake worth a notice.
      if (asked.op === "spraySymbol")
        sayRefused(here, kind, t(M.spray), done.why);
      else here.log.info(`${kind}: ${done.why}`);
    }
    hooks.onCommit?.(done.done);
  };

  return {
    onActivate(paged) {
      away = false;
      reader.attach(paged);
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      away = true;
      reset();
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      here = hostHere(host);
      const page = e.pageId;
      const [x, y] = e.pagePoint;
      const alt = e.modifiers.alt;
      queue.run(async () => {
        const symbol =
          kind === "sprayer" ? ((await currentSymbol(here))?.id ?? null) : null;
        if (kind === "sprayer" && !symbol && !alt) {
          here.log.warn(
            "Symbol Sprayer: the document has no symbol — define one first",
          );
          return;
        }
        const items = instancesIn(here.selection.get());
        options = symbolismOptionsOf(kind, reader);
        stroke = { page, line: [[x, y]], items, symbol, alt };
        if (DWELLS.has(kind) && dwellMs > 0 && !away) {
          stopTimer();
          timer = setInterval(() => {
            queue.run(() => {
              const line = stroke?.line;
              if (line) line.push(line[line.length - 1]!);
            });
            queue.run(preview);
          }, dwellMs);
        }
      });
      queue.run(preview);
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!e.pageId || !e.pagePoint) return;
      const page = e.pageId;
      const [x, y] = e.pagePoint;
      queue.run(() => {
        if (stroke?.page === page) stroke.line.push([x, y]);
        else if (!stroke && !away)
          host.overlay.setToolPreviews([brushAt(page, [x, y])]);
      });
      queue.run(preview);
    },
    onPointerUp(e: CanvasPointerEvent) {
      stopTimer();
      queue.run(async () => {
        stopTimer();
        if (!stroke) return;
        if (e.pageId !== stroke.page || !e.pagePoint) return reset();
        // The release point is the drag's last sample.
        const [x, y] = e.pagePoint;
        const last = stroke.line[stroke.line.length - 1]!;
        if (x !== last[0] || y !== last[1]) stroke.line.push([x, y]);
        await commit();
      });
    },
    onKey(e) {
      if (e.key !== "Escape") return;
      stopTimer();
      queue.run(() => {
        if (stroke) reset();
      });
    },
  };
}
