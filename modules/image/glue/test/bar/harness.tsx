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

// The image bar, mounted the way the host's control bar draws it (editor
// ADR 1254): the Target (the image's control-bar group, which the host
// lays out as one control of its own) and then the controls contributed
// for one context, in their groups' order, each drawn by its own render.

import type {
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { act, fireEvent, render } from "@testing-library/react";

import type { bundleOnFake } from "../command-kit";

type Kit = Awaited<ReturnType<typeof bundleOnFake>>;

export const T = "media.paged.image.tool";
export const ctx = (tool: string) => `paged.layout.tool:${T}.${tool}`;
export const RASTER = "rasterImage";

const all = <C extends { id: string }>(reg: {
  ids(): string[];
  get(id: string): unknown;
}) => reg.ids().map((id) => reg.get(id) as C);

export const controlsOf = (k: Kit) => all<ControlContribution>(k.fake.controls);
export const groupsOf = (k: Kit) =>
  all<ControlGroupContribution>(k.fake.controlGroups);
export const barGroupsOf = (k: Kit) =>
  all<ControlBarGroupContribution>(k.fake.controlBarGroups);

/** The controls of the image bar in `contexts`, in the bar's order. */
export function barControls(k: Kit, contexts: readonly string[]) {
  const groups = groupsOf(k);
  const controls = controlsOf(k).filter((c) =>
    c.contexts.some((x) => contexts.includes(x)),
  );
  const ids: string[] = [];
  for (const c of controls) if (!ids.includes(c.group)) ids.push(c.group);
  const order = (id: string) => groups.find((g) => g.id === id)?.order ?? 100;
  ids.sort((a, b) => order(a) - order(b));
  return ids.flatMap((id) => controls.filter((c) => c.group === id));
}

/** Mount the bar of a tool in the image (the image's context first). */
export function mountBar(k: Kit, tool: string | null) {
  const contexts = tool ? [RASTER, ctx(tool)] : [RASTER];
  const target = barGroupsOf(k).find((g) => g.scope.editContext === RASTER);
  const Target = target?.render;
  const Bar = () => (
    <div data-test-bar="">
      {Target ? (
        <span data-bar-field={target.id}>
          <Target editContext={RASTER} compact={false} />
        </span>
      ) : null}
      {barControls(k, contexts).map((c) => {
        const Render = c.render;
        const context = c.contexts.find((x) => contexts.includes(x))!;
        return (
          <span key={c.id} data-bar-field={c.id}>
            {Render ? (
              <Render context={context} placement="bar" compact={false} />
            ) : null}
          </span>
        );
      })}
    </div>
  );
  const view = render(<Bar />);
  const q = (selector: string) => {
    const el = view.container.querySelector(selector);
    if (!el) throw new Error(`no ${selector} in the bar`);
    return el as HTMLElement;
  };
  return {
    view,
    q,
    has: (selector: string) => view.container.querySelector(selector) !== null,
    text: (selector: string) => q(selector).textContent ?? "",
    /** The ids of the controls drawn, in order. */
    fields: () =>
      [...view.container.querySelectorAll("[data-bar-field]")].map((e) =>
        e.getAttribute("data-bar-field"),
      ),
    click: (selector: string) => act(() => void fireEvent.click(q(selector))),
    /** Press and hold (Compare), then release. */
    press: (selector: string) =>
      act(() => void fireEvent.pointerDown(q(selector))),
    release: (selector: string) =>
      act(() => void fireEvent.pointerUp(q(selector))),
    /** Choose `value` in the select inside `selector`. */
    choose: (selector: string, value: string) =>
      act(
        () =>
          void fireEvent.change(q(`${selector} select`), {
            target: { value },
          }),
      ),
    /** Type `value` into the number field inside `selector`, then Enter. */
    type: (selector: string, value: string) =>
      act(() => {
        const input = q(`${selector} input`) as HTMLInputElement;
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value } });
        fireEvent.keyDown(input, { key: "Enter" });
      }),
  };
}
