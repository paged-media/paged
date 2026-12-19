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

// What the control bar offers in its contexts (editor ADR 1254), as the
// entries the allocator places: the registered groups with their
// controls, the user's pins, and the groups bundles contributed through
// the older `controlBarGroup` door (each one custom control: the adapter
// that keeps `ControlBarGroupContribution` working). Pure: the registries'
// lists, the contexts and the user's arrangement in, entries out.

import type {
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
  ControlGroupLayout,
} from "@paged-media/plugin-api";
import { createElement } from "react";

import { appliesIn } from "../../registries/controls";
import type { BarEntry } from "./bar-layout";
import {
  pinEntryId,
  PROPERTY_PIN,
  type ContextBarPrefs,
} from "./bar-arrangement";

/** A group as the bar draws it. */
export interface BarGroupView {
  /** The group's id, `pin:<control>` for a pin, `offered:<group>` for the
   *  controls a group offers without placing them. */
  readonly id: string;
  readonly label: string;
  readonly controls: readonly ControlContribution[];
  readonly layout: ControlGroupLayout;
  readonly pinned: boolean;
  /** The context whose arrangement keeps it, when not the primary's: the
   *  workspace's, for its own groups and pins. */
  readonly keptIn?: string;
}

const LEGACY_PREFIX = "legacy:";

type Render = NonNullable<ControlContribution["render"]>;

/** The adapted render of each contributed one, made once: the bar's
 *  entries are computed anew with every change of the selection, and a new
 *  function there is a new component to React, which would mount the group
 *  again between a press on its button and the release. */
const ADAPTED = new WeakMap<ControlBarGroupContribution["render"], Render>();

function adaptedRender(render: ControlBarGroupContribution["render"]): Render {
  const known = ADAPTED.get(render);
  if (known) return known;
  const adapted: Render = (props) =>
    createElement(render, {
      editContext: props.context,
      compact: props.compact,
    });
  ADAPTED.set(render, adapted);
  return adapted;
}

/** A group contributed through `contribute.controlBarGroup`, as one
 *  custom control in a group of its own (the adapter). */
export function adaptLegacyGroup(g: ControlBarGroupContribution): {
  group: ControlGroupContribution;
  control: ControlContribution;
} {
  const label = g.title ?? g.id;
  return {
    group: {
      id: g.id,
      label,
      contexts: [g.scope.editContext],
      ...(g.order !== undefined ? { order: g.order } : {}),
      ...(g.priority !== undefined ? { priority: g.priority } : {}),
      ...(g.collapse !== undefined ? { collapse: g.collapse } : {}),
      ...(g.detail !== undefined ? { detail: g.detail } : {}),
      ...(g.compact !== undefined ? { compact: g.compact } : {}),
    },
    control: {
      id: `${LEGACY_PREFIX}${g.id}`,
      label,
      contexts: [g.scope.editContext],
      group: g.id,
      type: "custom",
      render: adaptedRender(g.render),
    },
  };
}

export interface BarOffer {
  contexts: readonly string[];
  controls: readonly ControlContribution[];
  groups: readonly ControlGroupContribution[];
  legacy: readonly ControlBarGroupContribution[];
  prefs: ContextBarPrefs;
  /** The workspace's context and its arrangement, kept beside the
   *  primary's: its groups and pins take their own order within the
   *  places the host's order gives them. */
  secondary?: { context: string; prefs: ContextBarPrefs };
}

/** Every control that applies in the contexts (search and Customize list
 *  these), the adapted ones included. */
export function applicableControls(offer: BarOffer): ControlContribution[] {
  const adapted = offer.legacy.map((g) => adaptLegacyGroup(g).control);
  return [...offer.controls, ...adapted].filter((c) =>
    appliesIn(c, offer.contexts),
  );
}

const layoutOf = (g: ControlGroupLayout): ControlGroupLayout => ({
  ...(g.priority !== undefined ? { priority: g.priority } : {}),
  ...(g.collapse !== undefined ? { collapse: g.collapse } : {}),
  ...(g.detail !== undefined ? { detail: g.detail } : {}),
  ...(g.compact !== undefined ? { compact: g.compact } : {}),
});

/** A field pinned by its path, with no control of its own: the
 *  inspector's field for the path, named as it was pinned. Its editor is
 *  chosen from the path's schema when it is drawn (`BarPropertyField`). */
function propertyPin(
  offer: BarOffer,
  id: string,
  prefs: ContextBarPrefs = offer.prefs,
  contexts: readonly string[] = offer.contexts,
): ControlContribution | undefined {
  if (!id.startsWith(PROPERTY_PIN)) return undefined;
  const path = id.slice(PROPERTY_PIN.length);
  if (path === "") return undefined;
  return {
    id,
    label: prefs.notes?.[id]?.label ?? path,
    contexts,
    group: id,
    type: "number",
    property: path,
  };
}

/** The bar's groups in its order. */
export function barGroupViews(offer: BarOffer): BarGroupView[] {
  const adapted = offer.legacy.map(adaptLegacyGroup);
  const controls = applicableControls(offer);
  const registered = [...offer.groups, ...adapted.map((a) => a.group)];
  const pins = offer.prefs.pins
    .map((id) => controls.find((c) => c.id === id) ?? propertyPin(offer, id))
    .filter((c): c is ControlContribution => c !== undefined);
  const second = offer.secondary;
  const secondPins = (second?.prefs.pins ?? [])
    .filter((id) => !offer.prefs.pins.includes(id))
    .map(
      (id) =>
        controls.find((c) => c.id === id && appliesIn(c, [second!.context])) ??
        propertyPin(offer, id, second!.prefs, [second!.context]),
    )
    .filter((c): c is ControlContribution => c !== undefined);
  const pinned = new Set([...pins, ...secondPins].map((c) => c.id));

  // Groups by id, in the host's order (then registration).
  const groupIds: string[] = [];
  for (const c of controls)
    if (!groupIds.includes(c.group)) groupIds.push(c.group);
  const rank = (id: string) => {
    const g = registered.find((r) => r.id === id);
    return g?.order ?? 100;
  };
  const firstSeen = (id: string) =>
    registered.findIndex((r) => r.id === id) >= 0
      ? registered.findIndex((r) => r.id === id)
      : registered.length + groupIds.indexOf(id);
  groupIds.sort((a, b) => rank(a) - rank(b) || firstSeen(a) - firstSeen(b));

  const views: BarGroupView[] = [];
  const offered: BarGroupView[] = [];
  for (const id of groupIds) {
    const g = registered.find(
      (r) => r.id === id && appliesIn(r, offer.contexts),
    );
    const members = controls.filter((c) => c.group === id && !pinned.has(c.id));
    const placed = members.filter((c) => (c.priority ?? 50) > 0);
    const held = members.filter((c) => (c.priority ?? 50) <= 0);
    const label = g?.label ?? members[0]?.label ?? id;
    const layout = g ? layoutOf(g) : {};
    if (placed.length > 0)
      views.push({
        id,
        label,
        controls: placed,
        layout: {
          ...layout,
          priority:
            layout.priority ?? Math.max(...placed.map((c) => c.priority ?? 50)),
        },
        pinned: false,
      });
    if (held.length > 0)
      offered.push({
        id: `offered:${id}`,
        label,
        controls: held,
        layout: { priority: 0, collapse: "more" },
        pinned: false,
      });
  }
  for (const c of pins)
    views.push({
      id: pinEntryId(c.id),
      label: c.label,
      controls: [c],
      layout: { priority: c.priority ?? 50, collapse: "more" },
      pinned: true,
    });
  for (const c of secondPins)
    views.push({
      id: pinEntryId(c.id),
      label: c.label,
      controls: [c],
      layout: { priority: c.priority ?? 50, collapse: "more" },
      pinned: true,
      keptIn: second!.context,
    });
  let all = [...views, ...offered];
  if (second) {
    // A group is the workspace's when its controls apply in the workspace's
    // context and in no other the bar is for.
    const others = offer.contexts.filter((c) => c !== second.context);
    const ownedBySecond = (v: BarGroupView) =>
      v.controls.length > 0 &&
      v.controls.every(
        (c) => appliesIn(c, [second.context]) && !appliesIn(c, others),
      );
    all = all.map((v) =>
      v.keptIn === undefined && ownedBySecond(v)
        ? { ...v, keptIn: second.context }
        : v,
    );
    all = ordered(all, second.prefs.order, (v) => v.keptIn === second.context);
  }
  return ordered(all, offer.prefs.order, (v) => v.keptIn === undefined);
}

/** `all` with the entries `mine` keeps sorted by `order`, each within the
 *  places those entries hold (the others stay where they are). An entry
 *  the order does not name follows the named ones, in its place. Pure. */
function ordered(
  all: readonly BarGroupView[],
  order: readonly string[] | undefined,
  mine: (v: BarGroupView) => boolean,
): BarGroupView[] {
  if (!order) return [...all];
  const at = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length + all.findIndex((v) => v.id === id) : i;
  };
  const slots = all.flatMap((v, i) => (mine(v) ? [i] : []));
  const sorted = slots.map((i) => all[i]!).sort((a, b) => at(a.id) - at(b.id));
  const out = [...all];
  slots.forEach((slot, k) => {
    out[slot] = sorted[k]!;
  });
  return out;
}

/** The narrowest useful width of a control without one of its own. */
const DEFAULT_WIDTH: Record<ControlContribution["type"], number> = {
  number: 88,
  length: 108,
  angle: 88,
  percent: 88,
  toggle: 40,
  select: 140,
  swatch: 44,
  action: 40,
  readout: 72,
  custom: 160,
};

/** control-bar.css: between two fields, about a group with its hairline,
 *  and what the group's ↗ adds to its first label. */
const FIELD_GAP = 10;
const GROUP_PAD = 25;
const DETAIL = 24;

/** A control's width: its own minimum, widened for its label row. */
export function controlWidth(
  c: ControlContribution,
  measure: (text: string) => number,
  labelExtra = 0,
): number {
  return Math.max(
    c.minWidth ?? DEFAULT_WIDTH[c.type],
    measure(c.label) + 4 + labelExtra,
  );
}

/** The allocator's entry for a group: its widths in each form. */
export function barEntryOf(
  view: BarGroupView,
  measure: (text: string) => number,
): BarEntry {
  const across = (cs: readonly ControlContribution[]) =>
    cs.reduce(
      (n, c, i) =>
        n +
        controlWidth(c, measure, i === 0 && view.layout.detail ? DETAIL : 0),
      0,
    ) +
    FIELD_GAP * Math.max(0, cs.length - 1) +
    GROUP_PAD;
  const hides = view.layout.compact?.hides ?? [];
  const kept = view.controls.filter((c) => !hides.includes(c.id));
  const compactWidth =
    view.layout.compact?.minWidth ??
    (hides.length > 0 ? across(kept) : undefined);
  return {
    id: view.id,
    full: across(view.controls),
    ...(compactWidth !== undefined
      ? {
          compact: compactWidth,
          hides: view.controls
            .filter((c) => hides.includes(c.id))
            .map((c) => c.id),
        }
      : {}),
    ...(view.layout.collapse === "label"
      ? { label: measure(view.label) + 56 + GROUP_PAD }
      : {}),
    controls: view.controls.map((c) => c.id),
    ...(view.layout.priority !== undefined
      ? { priority: view.layout.priority }
      : {}),
    ...(view.layout.collapse !== undefined
      ? { collapse: view.layout.collapse }
      : {}),
    pinned: view.pinned,
  };
}

/** A label's width in the bar's label face: the canvas measures it where
 *  it can, else 7.2 px a character. */
export function createLabelMeasure(): (text: string) => number {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    const canvas =
      typeof document !== "undefined" ? document.createElement("canvas") : null;
    ctx = canvas?.getContext("2d") ?? null;
    if (ctx) ctx.font = '400 13px "IBM Plex Sans", sans-serif';
  } catch {
    ctx = null;
  }
  return (text) => {
    const w = ctx?.measureText(text).width;
    return Math.ceil(typeof w === "number" && w > 0 ? w : text.length * 7.2);
  };
}
