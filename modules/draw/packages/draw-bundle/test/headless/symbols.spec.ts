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

// SYMBOLS — the commands and the panel the bundle registers. The commands run
// on the engine's symbols: their spec is symbols-engine.spec.ts. What a
// document of an older version kept is converted when it opens:
// older-documents.spec.ts.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";

import type { CommandContribution } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  symbolRowLabel,
  BREAK_SYMBOL_LINK_COMMAND_ID,
  DEFINE_SYMBOL_COMMAND_ID,
  DELETE_SYMBOL_COMMAND_ID,
  PLACE_SYMBOL_COMMAND_ID,
  REDEFINE_SYMBOL_COMMAND_ID,
  RENAME_SYMBOL_COMMAND_ID,
  RESET_SYMBOL_TRANSFORM_COMMAND_ID,
  SYMBOLS_COMMAND_IDS,
  SYMBOLS_PANEL_ID,
} from "../../src";
import { openHost } from "./host";

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

describe("draw conformance — SYMBOLS (Illustrator Phase 2, §16.1)", () => {
  describe("the bundle", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    it("registers the nine commands + the right-docked panel", () => {
      expect(SYMBOLS_COMMAND_IDS).toEqual([
        DEFINE_SYMBOL_COMMAND_ID,
        PLACE_SYMBOL_COMMAND_ID,
        REDEFINE_SYMBOL_COMMAND_ID,
        BREAK_SYMBOL_LINK_COMMAND_ID,
        RESET_SYMBOL_TRANSFORM_COMMAND_ID,
        RENAME_SYMBOL_COMMAND_ID,
        DELETE_SYMBOL_COMMAND_ID,
        // WP6.8 (draw ADR 365) — the engine lane's Replace and Options.
        "media.paged.draw.command.replaceSymbol",
        "media.paged.draw.command.symbolOptions",
      ]);
      for (const id of SYMBOLS_COMMAND_IDS) {
        expect(commandFor(h, id).category).toBe("Symbols");
      }
      // The titles carry the honest verbs (there is no description field).
      expect(commandFor(h, REDEFINE_SYMBOL_COMMAND_ID).title).toContain(
        "rebuilds every instance",
      );
      expect(commandFor(h, DELETE_SYMBOL_COMMAND_ID).title).toContain(
        "the placed artwork stays",
      );
      const panel = h
        .panelsContributed()
        .find((p) => p.id === SYMBOLS_PANEL_ID);
      expect(panel).toBeDefined();
      expect(panel!.title).toBe("Symbols");
      expect(panel!.defaultDock).toBe("right");
      expect(typeof panel!.component).toBe("function");
    });
  });

  describe("the panel surface", () => {
    it("the row label names the artwork, the registration and the blast radius", () => {
      expect(symbolRowLabel("center", 1, 3)).toBe(
        "1 piece · center registration · 3 instances",
      );
      expect(symbolRowLabel("topLeft", 2, 1)).toBe(
        "2 pieces · top left registration · 1 instance",
      );
    });
  });
});
