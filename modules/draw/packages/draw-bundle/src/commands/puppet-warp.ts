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

// PUPPET WARP as commands.
//
// `puppetWarp { holds, from, to, autoPins }` is one drag of the tool as data:
// the selected paths are pinned at every `holds` point and at `autoPins` more,
// and the pin at `from` is dragged to `to`. The engine bends them, one undo
// step (`puppetWarp`, engine ADR 1556).
//
// `puppetWarpTool` is Draw ▸ Distort and warp ▸ Puppet warp: it switches to the Puppet
// Warp tool. The contract has no "activate a tool" door; the editor's
// command registry, on the handle a command handler is given, does — it
// runs the `paged.tool.activate.<id>` command every rail entry has. That
// is read STRUCTURALLY, the way `tool-options.ts` reads the tool-settings
// store, and where it is absent (headless, another host) the command says
// how to reach the tool instead of pretending it switched.

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import {
  numberOr,
  payloadOf,
  pointOf,
  pointsOf,
  selectedPaths,
} from "./distort-shared";
import {
  chosen,
  draw,
  failed,
  noneIsA,
  type ArgsOf,
  type Drawing,
} from "./drawing";
import { hostHere } from "../open-document";

const M = defineMessages("draw.puppetWarp", {
  warp: "Puppet warp the selection",
  tool: "Puppet warp",
});

const C = "media.paged.draw.command";
export const PUPPET_WARP_COMMAND_ID = `${C}.puppetWarp`;
export const PUPPET_WARP_TOOL_COMMAND_ID = `${C}.puppetWarpTool`;
export const PUPPET_WARP_TOOL_ID = "media.paged.draw.tool.puppetWarp";
export const PUPPET_COMMAND_IDS = [
  PUPPET_WARP_COMMAND_ID,
  PUPPET_WARP_TOOL_COMMAND_ID,
] as const;

type Warp = ArgsOf<"puppetWarp">;

export const applyPuppetWarp = (
  host: BundleHost,
  warp: Warp,
): Promise<Drawing> => draw(host, { op: "puppetWarp", args: warp });

export async function runPuppetWarp(host: BundleHost, payload: unknown) {
  host = hostHere(host);
  const p = payloadOf(payload);
  const from = pointOf(p.from);
  const to = pointOf(p.to);
  if (!from || !to)
    return failed(
      "a puppet warp needs the pin to drag (from) and where it goes (to)",
    );
  chosen(host);
  const items = selectedPaths(host);
  if (items.length === 0) failed(noneIsA("a path"));
  const holds = pointsOf(p.holds).map((at) => ({ at }));
  const autoPins = Math.max(0, Math.round(numberOr(p.autoPins, 0)));
  const pins = [...holds, { at: from, to }];
  const done = await applyPuppetWarp(host, { items, pins, autoPins });
  if (!done.done) failed(done.why);
  return null;
}

/** The editor's command registry, read structurally (see the header). */
function invokeDoorOf(
  paged: unknown,
): ((id: string) => Promise<unknown>) | null {
  const commands = (
    paged as { registries?: { commands?: { invoke?: unknown } } } | null
  )?.registries?.commands;
  const invoke = commands?.invoke;
  return typeof invoke === "function"
    ? (id: string) =>
        Promise.resolve((invoke as (id: string) => unknown).call(commands, id))
    : null;
}

export function contributePuppetWarpCommands(host: BundleHost): Disposable {
  const subs = [
    registerCommand(host, {
      id: PUPPET_WARP_COMMAND_ID,
      title: M.warp,
      category: "Transform",
      handler: async (_paged, payload) => {
        if (payload !== undefined) return runPuppetWarp(host, payload);
        host.log.info(
          `${PUPPET_WARP_COMMAND_ID}: pick the Puppet Warp tool to pin and drag the selection`,
        );
        return null;
      },
    }),
    registerCommand(host, {
      id: PUPPET_WARP_TOOL_COMMAND_ID,
      title: M.tool,
      category: "Transform",
      handler: async (paged) => {
        const invoke = invokeDoorOf(paged) ?? invokeDoorOf(host.editor);
        if (!invoke) {
          host.log.info(
            `${PUPPET_WARP_TOOL_COMMAND_ID}: this host cannot switch tools for a plugin — pick Puppet Warp in the Free Transform flyout`,
          );
          return { activated: false };
        }
        try {
          await invoke(`paged.tool.activate.${PUPPET_WARP_TOOL_ID}`);
          return { activated: true };
        } catch (e) {
          host.log.warn(`${PUPPET_WARP_TOOL_COMMAND_ID}: ${String(e)}`);
          return { activated: false };
        }
      },
    }),
  ];
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
