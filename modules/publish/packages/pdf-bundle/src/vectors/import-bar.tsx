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

// The vector placement's control bar (Direct Layout 09.70; publish ADR 658, amendment 2026-12-18):
// while a PDF or AI file is open in File ▸ Import artwork ▸ PDF or AI as
// vectors and not yet placed, the host's bar carries the placement — the
// source page (n of N), the destination page, the scale and the size that
// lands, editable text frames or outlines (and what outlining loses), the
// dry run's notes, Place vectors and Cancel. The flow has no edit context of
// its own, so the controls apply in the host's layout contexts; they are
// registered when the flow opens and disposed when it closes (placed,
// cancelled, or the panel gone). They edit the panel's flow: one set of
// values, two surfaces.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  Disposable,
} from "@paged-media/plugin-api";
import { t, useStrings } from "@paged-media/strings";
import { useSyncExternalStore, type CSSProperties } from "react";

import {
  ARRIVE_AS,
  flowView,
  type ArriveAs,
  type ImportFlow,
} from "./import-flow";
import { SCALE_MAX, SCALE_MIN, splitReport } from "./import-plan";
import { AS_LABEL, BLOCKED, M } from "./import-text";

const NS = "media.paged.pdf.bar";

/** The host's layout contexts the placement applies in: wherever the user
 *  is in the document while the flow is open. */
export const IMPORT_BAR_CONTEXTS = [
  "paged.layout.document",
  "paged.layout.object",
  "paged.layout.locked",
  "paged.layout.text",
  "paged.layout.cell",
  "paged.layout.loaded",
] as const;

/** The groups and controls of the placement's bar, for `contribute`. */
export function importBar(
  host: BundleHost,
  flow: ImportFlow,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const contexts = [...IMPORT_BAR_CONTEXTS];
  const useFlow = () => {
    const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
    return { state, view: flowView(state) };
  };

  function SourcePage(_props: ControlProps) {
    const strings = useStrings();
    const { state } = useFlow();
    const count = state.info?.pages.length ?? 0;
    const Select = host.widgets.Select;
    return (
      <span data-pdf-bar="source" style={row}>
        <Select
          value={String(state.page)}
          disabled={count === 0}
          ariaLabel={strings.t(M.sourcePage)}
          options={Array.from({ length: count }, (_, i) => ({
            value: String(i + 1),
            label: strings.t(M.pageOf, { page: i + 1, count }),
          }))}
          onChange={(next) => flow.setPage(Number(next))}
        />
      </span>
    );
  }

  function ImportAs(_props: ControlProps) {
    const strings = useStrings();
    const { state } = useFlow();
    const Select = host.widgets.Select;
    return (
      <span data-pdf-bar="as" style={row}>
        <Select
          value={state.as}
          ariaLabel={strings.t(M.arriveAs)}
          options={ARRIVE_AS.map((as) => ({
            value: as,
            label: strings.t(AS_LABEL[as]),
          }))}
          onChange={(next) => flow.setAs(next as ArriveAs)}
        />
      </span>
    );
  }

  function Destination(_props: ControlProps) {
    const strings = useStrings();
    const { state, view } = useFlow();
    const Select = host.widgets.Select;
    return (
      <span data-pdf-bar="target" style={row}>
        <Select
          value={view.destination?.id ?? null}
          disabled={state.doc.pages.length === 0}
          ariaLabel={strings.t(M.destination)}
          options={state.doc.pages.map((p) => ({
            value: p.id,
            label: strings.t(M.destinationOption, { name: p.name }),
          }))}
          onChange={(next) => flow.setTarget(next)}
        />
      </span>
    );
  }

  function Scale(_props: ControlProps) {
    const strings = useStrings();
    const { view } = useFlow();
    const Field = host.widgets.NumericField;
    return (
      <span data-pdf-bar="scale" style={row}>
        <Field
          value={view.scale}
          suffix="%"
          min={SCALE_MIN}
          max={SCALE_MAX}
          precision={1}
          ariaLabel={strings.t(M.scale)}
          onCommit={(v) => flow.setScale(v)}
          // A blank scale stays blank, and Place waits for one.
          onClear={() => flow.setScale(null)}
        />
      </span>
    );
  }

  function FinalSize(_props: ControlProps) {
    const strings = useStrings();
    const { view } = useFlow();
    const Field = host.widgets.NumericField;
    return (
      <span data-pdf-bar="size" style={row}>
        <Field
          value={view.size?.widthPt ?? null}
          length
          precision={1}
          disabled
          ariaLabel={strings.t(M.width)}
        />
        <span aria-hidden="true">×</span>
        <Field
          value={view.size?.heightPt ?? null}
          length
          precision={1}
          disabled
          ariaLabel={strings.t(M.height)}
        />
      </span>
    );
  }

  function TextHandling(_props: ControlProps) {
    const strings = useStrings();
    const { state } = useFlow();
    const Select = host.widgets.Select;
    const note = strings.t(M.outlineNote);
    // Only artwork has text to handle.
    if (state.as !== "artwork") return <span style={readout}>—</span>;
    return (
      <span data-pdf-bar="text" style={row} title={note}>
        <Select
          value={state.text}
          ariaLabel={strings.t(M.textHandling)}
          options={[
            { value: "frames", label: strings.t(M.textFrames) },
            {
              value: "outlines",
              label: strings.t(M.textOutlines),
              description: note,
            },
          ]}
          onChange={(next) =>
            flow.setText(next === "outlines" ? "outlines" : "frames")
          }
        />
        {state.text === "outlines" ? (
          <span
            data-pdf-bar-outline-note=""
            role="note"
            title={note}
            style={{ ...readout, ...warning }}
          >
            {strings.t(M.outlineShort)}
          </span>
        ) : null}
      </span>
    );
  }

  function Notes(_props: ControlProps) {
    const strings = useStrings();
    const { state, view } = useFlow();
    const dry = view.dryRun;
    const exceptions = dry?.result ? splitReport(dry.result.losses).losses : [];
    const ai = state.info?.format === "ai" ? strings.t(M.ai) : null;
    const text = !view.dryKey
      ? null
      : !dry
        ? strings.t(M.checking)
        : !dry.result
          ? null
          : exceptions.length
            ? strings.t(M.exceptions, { count: exceptions.length })
            : strings.t(M.exact);
    return (
      <span
        data-pdf-bar="notes"
        data-pdf-bar-exceptions={dry?.result ? exceptions.length : undefined}
        style={readout}
        title={
          [...exceptions.map((l) => l.message), ai]
            .filter(Boolean)
            .join("\n") || undefined
        }
      >
        {text ?? "—"}
        {ai ? " · AI" : ""}
      </span>
    );
  }

  function PlaceVectors(_props: ControlProps) {
    const strings = useStrings();
    const { state, view } = useFlow();
    const can =
      state.info !== null &&
      !state.busy &&
      view.blocked === null &&
      view.destination !== null;
    return (
      <button
        type="button"
        data-pdf-bar="place"
        disabled={!can}
        title={
          can && view.destination && view.scale !== null
            ? strings.t(M.placeTitle, {
                page: state.page,
                target: view.destination.name,
                scale: view.scale,
              })
            : view.blocked
              ? strings.t(BLOCKED[view.blocked])
              : undefined
        }
        onClick={() => void flow.place()}
        style={primary}
      >
        {strings.t(
          state.busy
            ? M.placing
            : state.as === "artwork"
              ? M.place
              : M.placePage,
        )}
      </button>
    );
  }

  function Cancel(_props: ControlProps) {
    const strings = useStrings();
    return (
      <button
        type="button"
        data-pdf-bar="cancel"
        title={strings.t(M.cancelTitle)}
        onClick={() => flow.reset()}
        style={button}
      >
        {strings.t(M.cancel)}
      </button>
    );
  }

  const group = (
    id: string,
    label: string,
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `${NS}.${id}`,
    label,
    contexts,
    order,
    ...rest,
  });
  const custom = (
    groupId: string,
    id: string,
    label: string,
    render: ControlContribution["render"],
    rest: Partial<ControlContribution> = {},
  ): ControlContribution => ({
    id: `${NS}.${groupId}.${id}`,
    label,
    contexts,
    group: `${NS}.${groupId}`,
    type: "custom",
    render,
    ...rest,
  });
  const panel = { panel: "media.paged.pdf.panel.importVectors" };

  return {
    groups: [
      group("source", t(M.sourcePage), 1, { priority: 85, detail: panel }),
      group("placement", t(M.placement), 2, {
        priority: 90,
        collapse: "never",
      }),
      group("text", t(M.textHandling), 3, { priority: 60 }),
      group("notes", t(M.conversion), 4, { priority: 40, detail: panel }),
      group("actions", t(M.place), 5, { priority: 100, collapse: "never" }),
    ],
    controls: [
      custom("source", "page", t(M.sourcePage), SourcePage, {
        minWidth: 96,
        priority: 85,
      }),
      custom("source", "as", t(M.arriveAs), ImportAs, {
        minWidth: 140,
        priority: 80,
      }),
      custom("placement", "target", t(M.destination), Destination, {
        minWidth: 96,
        priority: 90,
      }),
      custom("placement", "scale", t(M.scale), Scale, {
        minWidth: 72,
        priority: 90,
      }),
      custom("placement", "size", t(M.finalSize), FinalSize, {
        minWidth: 150,
        priority: 70,
      }),
      custom("text", "mode", t(M.textHandling), TextHandling, {
        minWidth: 140,
        priority: 60,
      }),
      custom("notes", "summary", t(M.conversion), Notes, {
        minWidth: 160,
        priority: 40,
      }),
      custom("actions", "place", t(M.place), PlaceVectors, {
        minWidth: 96,
        priority: 100,
      }),
      custom("actions", "cancel", t(M.cancel), Cancel, {
        minWidth: 64,
        priority: 100,
      }),
    ],
  };
}

/** Register the placement's bar while the flow is open; nothing on a host
 *  that draws no controls. */
export function contributeImportBar(
  host: BundleHost,
  flow: ImportFlow,
): Disposable {
  if (!host.supports("contribute.control@1")) return { dispose() {} };
  const bar = importBar(host, flow);
  const handles: Disposable[] = [
    ...bar.groups.map((g) => host.contribute.controlGroup(g)),
    ...bar.controls.map((c) => host.contribute.control(c)),
  ];
  return {
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
    },
  };
}

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const readout: CSSProperties = {
  fontSize: 14,
  whiteSpace: "nowrap",
  color: "var(--pg-text-primary)",
};

const warning: CSSProperties = { color: "var(--pg-warning-fg)" };

const button: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 14,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const primary: CSSProperties = {
  ...button,
  fontWeight: 600,
};
