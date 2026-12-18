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

// The control bar's DOORS (extensions ADR 348; amendment 2, Direct Layout
// C1): `contribute.controlBarGroup`, `contribute.control` and
// `contribute.controlGroup`, and their dynamic probes. A control-bar group
// borrows its edit context's declaration, like a frame surface: a group for
// a context that can never be active is a silently dead group. A control or
// a control group applies in the host's layout contexts (`paged.layout.*`)
// or in the bundle's own edit contexts, borrowing their declaration.

import type {
  ContributionSurface,
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
  Disposable,
  PagedEditor,
} from "@paged-media/plugin-api";

import { toDisposable } from "./disposables.js";

/** The prefix of the host's layout contexts (`paged.layout.text`,
 *  `paged.layout.tool:<id>`, …), which any bundle's control may name. */
export const HOST_LAYOUT_CONTEXT = "paged.layout.";

const CONTROL_TYPES: ReadonlySet<string> = new Set([
  "number",
  "length",
  "angle",
  "percent",
  "toggle",
  "select",
  "swatch",
  "action",
  "readout",
  "custom",
]);

/** What is wrong with a control's shape, or null: one canonical door
 *  (`property` or `command`) or its own `render`; `custom` draws itself. */
export function controlShapeProblem(c: ControlContribution): string | null {
  if (typeof c.label !== "string" || c.label.trim() === "")
    return "a control needs a label";
  if (!CONTROL_TYPES.has(c.type)) return `unknown type "${String(c.type)}"`;
  if (typeof c.group !== "string" || c.group === "")
    return "a control needs a group";
  if (c.property !== undefined && c.command !== undefined)
    return "name property or command, not both";
  if (c.type === "custom" && typeof c.render !== "function")
    return "a custom control needs render";
  if (
    c.property === undefined &&
    c.command === undefined &&
    typeof c.render !== "function"
  )
    return "a control needs property, command or render";
  if (c.type === "action" && c.command === undefined && !c.render)
    return "an action needs a command";
  return null;
}

type Registries = PagedEditor["registries"] | undefined;

/** What the doors borrow from the bundle host that opens them. */
export interface ControlDoorHost {
  /** Throws unless `id` is under the bundle's namespace. */
  assertNamespaced(id: string, kind: string): void;
  /** Throws unless `type` names an edit context this bundle declared and
   *  registered. */
  requireOwnContext(type: string | undefined, door: string): void;
  /** The editor's shell registries, read at each call. */
  registries(): Registries;
  /** Keeps a registration with the bundle's other disposables. */
  add(registration: Disposable): Disposable;
  warn(message: string): void;
}

export type ControlDoors = Pick<
  ContributionSurface,
  "controlBarGroup" | "control" | "controlGroup"
>;

/** The three doors of one bundle host. */
export function createControlDoors(host: ControlDoorHost): ControlDoors {
  /** A control's contexts: at least one, each a host layout context or an
   *  edit context this bundle registered. */
  const requireContexts = (
    contexts: readonly string[] | undefined,
    door: string,
  ): void => {
    if (!Array.isArray(contexts) || contexts.length === 0) {
      throw new Error(
        `plugin-api: ${door} — contexts[] needs at least one context`,
      );
    }
    for (const context of contexts) {
      if (
        typeof context === "string" &&
        context.startsWith(HOST_LAYOUT_CONTEXT)
      )
        continue;
      host.requireOwnContext(context, door);
    }
  };
  /** Registers into `reg`, or warns that the host wired none. */
  const into = <T>(
    reg: { register(c: T): Disposable } | undefined,
    c: T,
    nothing: string,
  ): Disposable => {
    if (!reg) {
      host.warn(nothing);
      return host.add(toDisposable(() => {}));
    }
    return host.add(reg.register(c));
  };
  return {
    controlBarGroup(c: ControlBarGroupContribution) {
      host.assertNamespaced(c.id, "controlBarGroup");
      host.requireOwnContext(
        c.scope?.editContext,
        "contribute.controlBarGroup",
      );
      return into(
        host.registries()?.controlBarGroups,
        c,
        `contribute.controlBarGroup("${c.id}") registered nothing — the host ` +
          `wired no control-bar registry (probe supports("controlBar.groups@1"))`,
      );
    },
    control(c: ControlContribution) {
      host.assertNamespaced(c.id, "control");
      requireContexts(c.contexts, "contribute.control");
      const problem = controlShapeProblem(c);
      if (problem) {
        throw new Error(
          `plugin-api: contribute.control("${c.id}") — ${problem}`,
        );
      }
      return into(
        host.registries()?.controls,
        c,
        `contribute.control("${c.id}") registered nothing — the host ` +
          `wired no control registry (probe supports("controlBar.controls@1"))`,
      );
    },
    controlGroup(c: ControlGroupContribution) {
      host.assertNamespaced(c.id, "controlGroup");
      requireContexts(c.contexts, "contribute.controlGroup");
      if (typeof c.label !== "string" || c.label.trim() === "") {
        throw new Error(
          `plugin-api: contribute.controlGroup("${c.id}") — a group needs a label`,
        );
      }
      return into(
        host.registries()?.controlGroups,
        c,
        `contribute.controlGroup("${c.id}") registered nothing — the host ` +
          `wired no control registry (probe supports("controlBar.controls@1"))`,
      );
    },
  };
}

/** The dynamic probes the doors' registries answer: a host that draws
 *  control-bar groups (`controlBar.groups@1`) and one that allocates
 *  controls (`controlBar.controls@1`). */
export function controlBarFeatures(registries: Registries): string[] {
  return [
    ...(registries?.controlBarGroups ? ["controlBar.groups@1"] : []),
    ...(registries?.controls ? ["controlBar.controls@1"] : []),
  ];
}
