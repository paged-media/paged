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

// DIRECT LAYOUT 09.44 — a selected repeat's parameters on the bar, while
// the Repeat tool is in hand: Mode, the kind's own numbers (Copies,
// Radius and Sweep for a ring; Columns and Rows for a grid; the Axis of a
// mirror), Source (select the one definition the copies follow) and
// Repeat options… (the panel). Nothing shows a value until a repeat is
// selected: the controls are an existing repeat's, never a new one's.
// A selection that holds no repeat is told what to select, and where a
// repeat is made (Direct Layout 10.11).
//
// A change is a parameter write through the object model (draw ADR 323):
// the recipe's parameters land in the document's label, undoably, and the
// automatic update rebuilds the instances inside the same undo step, so
// one undo brings back the old parameters with the old instances. With
// the automatic update off the write changes the recipe only and the
// artwork follows on Update (24.01), as for every recipe parameter.

import type {
  BundleHost,
  ControlContribution,
  ElementId,
  ObjectOp,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import type { RepeatKind } from "@paged-media/vector-geometry";

import {
  REPEAT_DEFAULTS,
  findRepeatRecord,
  readRepeatLibrary,
  repeatClipOf,
  repeatInstanceOf,
  repeatGroupOf,
  repeatLinks,
  repeatSourceOf,
  type RepeatParams,
} from "../commands/repeat";
import { linkIndex } from "../link-index";
import { addressOf } from "../object-model/shared";
import { REPEAT_PANEL_ID } from "../panels/repeat-panel";
import { REPEAT_TOOL_IDS } from "../tools";
import { BAR } from "./messages";
import {
  createLiveRead,
  selectionNow,
  useBarStore,
  watchSelectionAndDocument,
  type LiveRead,
} from "./store";
import { hostHere } from "../open-document";

/** The selected repeat, as the document has it. */
export interface RepeatReading {
  repeat: string;
  name: string;
  params: RepeatParams;
  sources: ElementId[];
  /** The copies on the page (the source not counted). */
  instances: number;
}

/** The repeat a selected element belongs to: its own link, or — for a
 *  group, the way a repeat is selected on the page — a member's. */
async function repeatOfSelection(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<string | null> {
  const index = linkIndex(host);
  const linkOf = async (id: ElementId) => {
    const env = await index.envelopeOf(id);
    return (
      repeatSourceOf(env)?.repeat ??
      repeatInstanceOf(env)?.repeat ??
      repeatClipOf(env)?.repeat ??
      null
    );
  };
  for (const id of ids) {
    if (id.kind !== "group") {
      const linked = await linkOf(id);
      if (linked) return linked;
      continue;
    }
    type Node = { id?: ElementId | null; children?: Node[] };
    const find = (nodes: readonly Node[]): Node | null => {
      for (const n of nodes) {
        if (n.id?.kind === "group" && n.id.id === id.id) return n;
        const inner = n.children ? find(n.children) : null;
        if (inner) return inner;
      }
      return null;
    };
    const group = find((await index.tree()) as unknown as Node[]);
    for (const child of group?.children ?? []) {
      if (!child.id) continue;
      const linked = await linkOf(child.id);
      if (linked) return linked;
    }
  }
  return null;
}

/** Read the selected repeat, or null. */
export async function readSelectedRepeat(
  host: BundleHost,
): Promise<RepeatReading | null> {
  const repeat = await repeatOfSelection(host, selectionNow(host));
  if (!repeat) return null;
  const library = await readRepeatLibrary(host);
  const links = await repeatLinks(host, repeat, library);
  const record = findRepeatRecord(library, repeat);
  return {
    repeat,
    name: record?.name ?? repeat,
    params: record?.params ?? REPEAT_DEFAULTS,
    sources: links.sources.map((s) => s.id),
    instances: links.instances.length,
  };
}

export type RepeatBar = LiveRead<RepeatReading | null> & {
  /** True while the selection holds something and none of it belongs to
   *  a repeat (a plain rectangle, say). */
  miss: LiveRead<boolean>;
};

export function createRepeatBar(host: BundleHost): RepeatBar {
  const watch = (changed: () => void) => {
    const off = watchSelectionAndDocument(host, changed);
    const sub = linkIndex(host).onDidChange(changed);
    return () => {
      off();
      sub.dispose();
    };
  };
  const miss = createLiveRead<boolean>(
    false,
    async () => {
      const ids = selectionNow(host);
      return ids.length > 0 && (await repeatOfSelection(host, ids)) === null;
    },
    watch,
  );
  return Object.assign(
    createLiveRead<RepeatReading | null>(
      null,
      () => readSelectedRepeat(host),
      watch,
    ),
    { miss },
  );
}

/** Write `patch` into the selected repeat's parameters: one undo step,
 *  the instances rebuilt in it. The rebuild replaces the repeat's group;
 *  a selection that held the old one moves to the new one. */
export async function updateSelectedRepeat(
  host: BundleHost,
  bar: RepeatBar,
  patch: Partial<RepeatParams>,
): Promise<void> {
  host = hostHere(host);
  const reading = bar.get();
  if (!reading) return;
  const address = addressOf("repeat", reading.repeat);
  const ops: ObjectOp[] = Object.entries(patch).map(([path, value]) => ({
    op: "set",
    address,
    path,
    value,
  }));
  const heldGroup = selectionNow(host).some((id) => id.kind === "group");
  const out = await host.objects.batch(ops, { label: t(BAR.repeatGroup) });
  if (!out.applied) {
    host.log.warn(`repeat bar: ${JSON.stringify(out)}`);
    return;
  }
  const source = reading.sources[0];
  const group = heldGroup && source ? await repeatGroupOf(host, source) : null;
  if (group) await host.selection.set([group]);
  bar.refresh();
}

function ModeControl({ host, bar }: { host: BundleHost; bar: RepeatBar }) {
  const reading = useBarStore(bar);
  const miss = useBarStore(bar.miss);
  if (!reading)
    return (
      <BarReadout
        id="repeat.mode"
        text={t(miss ? BAR.notRepeat : BAR.noRepeat)}
      />
    );
  return (
    <BarSegments
      id="repeat.mode"
      label={t(BAR.mode)}
      value={reading.params.kind}
      options={[
        { value: "radial", label: t(BAR.radial) },
        { value: "grid", label: t(BAR.grid) },
        { value: "mirror", label: t(BAR.mirror) },
      ]}
      onChange={(kind) =>
        void updateSelectedRepeat(host, bar, { kind: kind as RepeatKind })
      }
    />
  );
}

type NumberKey =
  "count" | "radiusPt" | "sweepDeg" | "columns" | "rows" | "angleDeg";

function NumberControl({
  host,
  bar,
  field,
  kind,
  label,
  length,
  suffix,
  min,
}: {
  host: BundleHost;
  bar: RepeatBar;
  field: NumberKey;
  kind: RepeatKind;
  label: string;
  length?: boolean;
  suffix?: string;
  min?: number;
}) {
  const reading = useBarStore(bar);
  const { NumericField } = host.widgets;
  const live = reading?.params.kind === kind ? reading : null;
  // Copies counts the source, as the recipe does (Illustrator's count).
  const value = live ? live.params[field] : null;
  return (
    <span data-draw-bar-field={`repeat.${field}`}>
      <NumericField
        value={value}
        length={length}
        suffix={suffix}
        min={min}
        ariaLabel={label}
        disabled={!live}
        onCommit={(v) => void updateSelectedRepeat(host, bar, { [field]: v })}
      />
    </span>
  );
}

function SourceControl({ host, bar }: { host: BundleHost; bar: RepeatBar }) {
  const reading = useBarStore(bar);
  return (
    <BarButton
      id="repeat.source"
      label={t(BAR.editSource)}
      unavailable={
        reading && reading.sources.length > 0 ? null : t(BAR.noRepeat)
      }
      onClick={() => {
        if (reading) void host.selection.set(reading.sources);
      }}
    />
  );
}

function MoreControl({ host }: { host: BundleHost }) {
  const canOpen = host.supports("shell.openPanel@1");
  return (
    <BarButton
      id="repeat.more"
      label={t(BAR.moreRepeat)}
      unavailable={canOpen ? null : t(BAR.moreRepeat)}
      onClick={() => void host.shell.openPanel(REPEAT_PANEL_ID)}
    />
  );
}

export const REPEAT_GROUP = "media.paged.draw.bar.repeat";

export function repeatControls(
  host: BundleHost,
  bar: RepeatBar,
): ControlContribution[] {
  const contexts = REPEAT_TOOL_IDS.map((id) => `paged.layout.tool:${id}`);
  const base = { contexts, group: REPEAT_GROUP, type: "custom" as const };
  const number = (
    field: NumberKey,
    kind: RepeatKind,
    label: string,
    extra: {
      length?: boolean;
      suffix?: string;
      min?: number;
      priority: number;
    },
  ): ControlContribution => ({
    ...base,
    id: `media.paged.draw.bar.repeat.${field}`,
    label,
    minWidth: 72,
    priority: extra.priority,
    render: () => (
      <NumberControl
        host={host}
        bar={bar}
        field={field}
        kind={kind}
        label={label}
        length={extra.length}
        suffix={extra.suffix}
        min={extra.min}
      />
    ),
  });
  return [
    {
      ...base,
      id: "media.paged.draw.bar.repeat.mode",
      label: t(BAR.mode),
      minWidth: 180,
      priority: 90,
      render: () => <ModeControl host={host} bar={bar} />,
    },
    number("count", "radial", t(BAR.copies), { min: 2, priority: 85 }),
    number("radiusPt", "radial", t(BAR.radius), {
      length: true,
      min: 0,
      priority: 80,
    }),
    number("sweepDeg", "radial", t(BAR.sweep), { suffix: "°", priority: 70 }),
    number("columns", "grid", t(BAR.columns), { min: 1, priority: 85 }),
    number("rows", "grid", t(BAR.rows), { min: 1, priority: 85 }),
    number("angleDeg", "mirror", t(BAR.axis), { suffix: "°", priority: 80 }),
    {
      ...base,
      id: "media.paged.draw.bar.repeat.source",
      label: t(BAR.anchorEdit),
      minWidth: 72,
      priority: 60,
      render: () => <SourceControl host={host} bar={bar} />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.repeat.more",
      label: t(BAR.more),
      minWidth: 120,
      priority: 40,
      render: () => <MoreControl host={host} />,
    },
  ];
}
