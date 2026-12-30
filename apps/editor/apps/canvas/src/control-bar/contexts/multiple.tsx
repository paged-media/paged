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

// The control bar for several page items (CB-2a, study 09.08): what they
// align to and the key object, the six alignments, a fixed spacing and
// distribute, and Group. Every route aligns through `paged.align.objects`
// with the editor's one Align scope (`ALIGN_SCOPE`, the Align panel's too):
// the same reference, the same key, the same spacing. Hovering or focusing
// an alignment shows its reference on the canvas; a key that has left the
// selection pauses aligning to it until another is chosen.

import {
  ALIGN_SCOPE,
  ALIGN_TO,
  alignScopeArgs,
  alignSpacingOf,
  chooseKeyObject,
  effectiveKeyObject,
  keyObjectPaused,
  previewAlignReference,
  useObjectModel,
  useRegistries,
  useScoped,
  useSelection,
  type AlignTo,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";
import { NumericField } from "@paged-media/ui";
import { useSyncExternalStore } from "react";

import { ALIGN_COMMAND, type AlignKind } from "../../commands/align-args";
import { ToolPill } from "../pills";
import { BarChoice } from "./kit";
import { useItemNames } from "./reads";
import { HC, OB } from "./messages";
import { barContribution, fromCount, type BarContribution } from "./types";

const OBJECT = [BAR_CONTEXT.object] as const;

const TO_LABEL: Record<AlignTo, string> = {
  selection: OB.toSelection,
  keyObject: OB.toKeyObject,
  margins: OB.toMargins,
  page: OB.toPage,
  spread: OB.toSpread,
};

const HORIZONTAL = [
  ["left", "ui-obj-align-left", OB.alignLeft],
  ["centerH", "ui-obj-align-center-h", OB.alignCenterH],
  ["right", "ui-obj-align-right", OB.alignRight],
] as const;
const VERTICAL = [
  ["top", "ui-obj-align-top", OB.alignTop],
  ["centerV", "ui-obj-align-center-v", OB.alignCenterV],
  ["bottom", "ui-obj-align-bottom", OB.alignBottom],
] as const;
const DISTRIBUTE = [
  ["spaceH", "ui-space-h", OB.distributeH],
  ["spaceV", "ui-space-v", OB.distributeV],
] as const;

/** The editor's Align scope, followed. */
function useAlignScope() {
  const store = useScoped(ALIGN_SCOPE);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { store, state };
}

/** Align or distribute the selection, as every route does. */
function useAlign() {
  const { commands } = useRegistries();
  const model = useObjectModel();
  const { elementSelection } = useSelection();
  const { store, state } = useAlignScope();
  const paused = keyObjectPaused(state, elementSelection);
  const run = (kind: AlignKind) => {
    if (!model || paused) return;
    const spacing = alignSpacingOf(store.get());
    void commands
      .invoke(ALIGN_COMMAND, {
        kind,
        targets: elementSelection.map((id) => model.addressOf(id)),
        ...alignScopeArgs(store.get(), elementSelection, (id) =>
          model.addressOf(id),
        ),
        ...(spacing !== null && kind.startsWith("space") ? { spacing } : {}),
      })
      .catch(() => {});
  };
  return { run, paused, store };
}

function AlignToChoice() {
  const strings = useStrings();
  const { store, state } = useAlignScope();
  return (
    <BarChoice
      testId="align-to"
      label={strings.t(OB.alignTo)}
      value={state.to}
      options={ALIGN_TO.map((to) => [to, strings.t(TO_LABEL[to])] as const)}
      onChange={(to) => store.set({ ...store.get(), to })}
    />
  );
}

/** The key object: chosen from the selection; choosing one aligns to it. */
function KeyChoice() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const { store, state } = useAlignScope();
  const names = useItemNames(elementSelection, elementSelection[0]?.kind ?? "");
  const paused = keyObjectPaused(state, elementSelection);
  const key = paused ? null : effectiveKeyObject(state, elementSelection);
  const index = key
    ? elementSelection.findIndex(
        (id) => JSON.stringify(id) === JSON.stringify(key),
      )
    : -1;
  return (
    <span
      data-key-paused={paused ? "" : undefined}
      title={paused ? strings.t(OB.keyPaused) : undefined}
    >
      <BarChoice
        testId="align-key"
        label={strings.t(OB.key)}
        value={index >= 0 ? String(index) : null}
        placeholder={paused ? strings.t(OB.keyPaused) : "—"}
        options={names.map((n, i) => [String(i), n] as const)}
        onChange={(v) => {
          const id = elementSelection[Number(v)];
          if (id) chooseKeyObject(store, elementSelection, id);
        }}
      />
    </span>
  );
}

function AlignRow({
  buttons,
}: {
  buttons: ReadonlyArray<readonly [AlignKind, string, string]>;
}) {
  const strings = useStrings();
  const { run, paused, store } = useAlign();
  return (
    <span
      className="pg-bar-segments"
      onPointerEnter={() => previewAlignReference(store, true)}
      onPointerLeave={() => previewAlignReference(store, false)}
      onFocus={() => previewAlignReference(store, true)}
      onBlur={() => previewAlignReference(store, false)}
    >
      {buttons.map(([kind, icon, title]) => (
        <ToolPill
          key={kind}
          icon={icon}
          title={strings.t(paused ? OB.keyPaused : title)}
          disabled={paused}
          onClick={() => run(kind)}
          testId={
            kind.startsWith("space") ? `distribute-${kind}` : `align-${kind}`
          }
        />
      ))}
    </span>
  );
}

function Horizontal() {
  return <AlignRow buttons={HORIZONTAL} />;
}
function Vertical() {
  return <AlignRow buttons={VERTICAL} />;
}
function Distribute() {
  return <AlignRow buttons={DISTRIBUTE} />;
}

/** The gap Distribute keeps: empty measures it (Use spacing off). */
function Spacing() {
  const strings = useStrings();
  const { store, state } = useAlignScope();
  const on = state.useSpacing === true;
  return (
    <NumericField
      variant="bar"
      aria-label={strings.t(OB.spacing)}
      title={strings.t(OB.spacingTitle)}
      value={on ? (state.spacing ?? 0) : null}
      length
      min={0}
      placeholder={strings.t(OB.spacingAuto)}
      onCommit={(pt) =>
        store.set({ ...store.get(), useSpacing: true, spacing: pt })
      }
      onClear={() => store.set({ ...store.get(), useSpacing: false })}
      dataAttributes={{ "data-control-field": "align-spacing" }}
    />
  );
}

export function multipleContribution(): BarContribution {
  const { g, c } = barContribution();
  const two = fromCount(2, () => t(HC.needsTwo));
  const groups: ControlGroupContribution[] = [
    // Present only with two or more objects selected (09.08). Align stays
    // ahead of rotation and opacity; without the room for all of it, first
    // the key object goes to More, then it is its name. Distributing and
    // grouping go to More first.
    g("align", t(HC.align), OBJECT, 30, {
      priority: 57,
      collapse: "label",
      detail: { panel: "paged.align" },
      compact: { hides: ["paged.layout.alignKey"] },
    }),
    g("distribute", t(OB.distribute), OBJECT, 32, {
      priority: 44,
      detail: { panel: "paged.align" },
    }),
    g("structure", t(OB.structure), OBJECT, 45, { priority: 43 }),
  ];
  const controls: ControlContribution[] = [
    c("alignTo", "align", t(OB.alignTo), OBJECT, {
      type: "select",
      minWidth: 104,
      availability: two,
      render: AlignToChoice,
    }),
    c("alignKey", "align", t(OB.key), OBJECT, {
      type: "select",
      minWidth: 112,
      availability: two,
      render: KeyChoice,
    }),
    c("alignObjects", "align", t(OB.horizontal), OBJECT, {
      command: ALIGN_COMMAND,
      minWidth: 96,
      availability: two,
      render: Horizontal,
    }),
    c("alignVertical", "align", t(OB.vertical), OBJECT, {
      command: ALIGN_COMMAND,
      minWidth: 96,
      availability: two,
      render: Vertical,
    }),
    c("alignSpacing", "distribute", t(OB.spacing), OBJECT, {
      type: "length",
      minWidth: 80,
      availability: two,
      render: Spacing,
    }),
    c("distribute", "distribute", t(OB.distribute), OBJECT, {
      command: ALIGN_COMMAND,
      minWidth: 64,
      availability: two,
      render: Distribute,
    }),
    c("group", "structure", t(HC.group), OBJECT, {
      type: "action",
      command: "paged.object.group",
      availability: two,
    }),
  ];
  return { groups, controls };
}
