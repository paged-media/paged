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

// The draw bar, mounted the way the host's control bar draws it (editor
// ADR 1254): the controls the bundle contributed for one context, in
// their groups' order, each under its label, each drawn by its own
// `render`. The specs drive it through the panel harness's mount, so a
// bar is clicked, typed into and read exactly as a panel is.

import type {
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { mountPanel, type MountedPanel } from "../panels/harness";

/** Where the bar's contributions are read from: the headless host's
 *  recording, or the unit rig's fake registries. */
export interface BarSource {
  host: HeadlessHost["host"];
  controls(): ControlContribution[];
  groups(): ControlGroupContribution[];
}

export const headlessBar = (h: HeadlessHost): BarSource => ({
  host: h.host,
  controls: () => h.controlsContributed(),
  groups: () => h.controlGroupsContributed(),
});

export const fakeBar = (r: {
  host: HeadlessHost["host"];
  fake: { registered<T>(name: "controls" | "controlGroups"): T[] };
}): BarSource => ({
  host: r.host,
  controls: () => r.fake.registered<ControlContribution>("controls"),
  groups: () => r.fake.registered<ControlGroupContribution>("controlGroups"),
});

/** The controls that apply in `context`, in the bar's order (group
 *  order, then registration). */
export function barControls(
  source: BarSource,
  context: string,
): {
  group: ControlGroupContribution | undefined;
  controls: ControlContribution[];
}[] {
  const groups = source.groups();
  const controls = source
    .controls()
    .filter((c) => c.contexts.includes(context));
  const ids: string[] = [];
  for (const c of controls) if (!ids.includes(c.group)) ids.push(c.group);
  const order = (id: string) => groups.find((g) => g.id === id)?.order ?? 100;
  ids.sort((a, b) => order(a) - order(b));
  return ids.map((id) => ({
    group: groups.find((g) => g.id === id),
    controls: controls.filter((c) => c.group === id),
  }));
}

/** Mount the bar of `context`. */
export function mountBar(
  from: HeadlessHost | BarSource,
  context: string,
): Promise<MountedPanel> {
  const source = "controlsContributed" in from ? headlessBar(from) : from;
  const Bar = () => (
    <div data-test-bar={context}>
      {barControls(source, context).map(({ group, controls }) => (
        <div
          key={group?.id ?? controls[0]!.group}
          role="group"
          aria-label={group?.label}
          data-bar-entry={group?.id ?? controls[0]!.group}
        >
          {controls.map((c) => {
            const Render = c.render;
            return (
              <span key={c.id} data-bar-field={c.id}>
                <span data-bar-label="">{c.label}</span>
                {Render ? (
                  <Render context={context} placement="bar" compact={false} />
                ) : null}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
  return mountPanel({ host: source.host } as HeadlessHost, () => ({
    title: "bar",
    defaultDock: "right",
    component: Bar,
  }));
}
