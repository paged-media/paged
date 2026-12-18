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

// The Slide and Deck panels' commands (Direct Layout 28.03, 28.06) against
// a recording host: Move to position writes the slide's `index` once, only
// inside 1 to the slide count; the deck's fonts open the Fonts panel.

import { describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { BundleHost, CommandContribution } from "@paged-media/plugin-api";

import { contributeSlidePanelCommands } from "../src/panel-bindings";
import { MOVE_SLIDE_TO_COMMAND, SHOW_FONTS_COMMAND } from "../src/panels";

const DECK = "plugin:media.paged.slide/deck/deck";
const SLIDE = "plugin:media.paged.slide/slide/p4";

function recordingHost() {
  const commands = new Map<string, CommandContribution>();
  const sets: Array<[string, string, unknown]> = [];
  const opened: string[] = [];
  const none = { dispose() {} };
  const host = {
    supports: (f: string) =>
      [
        "contribute.objectModel@1",
        "contribute.schemaPanel@1",
        "shell.openPanel@1",
      ].includes(f),
    manifest: { capabilities: {} },
    contribute: new Proxy(
      {},
      {
        get: (_t, key) =>
          key === "command"
            ? (c: CommandContribution) => {
                commands.set(c.id, c);
                return { dispose: () => commands.delete(c.id) };
              }
            : () => none,
      },
    ),
    objects: {
      query: async (s: string) => (s.endsWith("/deck") ? [DECK] : []),
      get: async (_a: string, path: string) =>
        path === "slideCount"
          ? { kind: "value", value: 12 }
          : { kind: "absent" },
      set: async (a: string, path: string, v: unknown) => {
        sets.push([a, path, v]);
        return { applied: true, undoSteps: 1 };
      },
      onDidChange: () => none,
      invoke: async () => null,
    },
    bindings: {
      publish() {},
      get: () => undefined,
      delete() {},
      onDidChange: () => none,
    },
    selection: { get: () => [], onDidChange: () => none },
    shell: { openPanel: (id: string) => opened.push(id) },
  };
  return { host: host as unknown as BundleHost, commands, sets, opened };
}

describe("the slide panels' commands", () => {
  it("Move to position sets the slide's index inside 1 to the slide count, and nothing outside it", async () => {
    covers("command:media.paged.slide.command.moveSlideTo");
    const r = recordingHost();
    const handle = contributeSlidePanelCommands(r.host);
    const move = r.commands.get(MOVE_SLIDE_TO_COMMAND);
    expect(move).toBeDefined();
    for (const position of [0, 13, 2.5, "6"])
      await move!.handler(null, { slide: SLIDE, position });
    expect(r.sets).toEqual([]);
    await move!.handler(null, { slide: SLIDE, position: 12 });
    expect(r.sets).toEqual([[SLIDE, "index", 12]]);
    handle.dispose();
    expect(r.commands.size).toBe(0);
  });

  it("Fonts… opens the editor's Fonts panel", async () => {
    covers("command:media.paged.slide.command.showFonts");
    const r = recordingHost();
    const handle = contributeSlidePanelCommands(r.host);
    await r.commands.get(SHOW_FONTS_COMMAND)!.handler(null, undefined);
    expect(r.opened).toEqual(["paged.fonts"]);
    handle.dispose();
    expect(r.commands.size).toBe(0);
  });
});
