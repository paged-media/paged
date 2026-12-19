/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Gradients → Edit gradient… (Direct Layout 19.06; was the Gradient options
// panel, `paged.gradient-options`, and the Gradients panel's ramp editor):
// the SHARED definition of one gradient, as a drawer of the picker's
// Gradients tab that loads the first time it opens.
//
//   · Everything here is a DRAFT of the definition (`gradient:<id>`: its
//     name, type and stops) until Update gradient, which writes the whole
//     of it as ONE `editGradient`: one undo step, every object that uses
//     the gradient following at once. Cancel (or Back) drops the draft;
//     nothing was written, so the shared definition is as it was.
//   · Select a stop on the ramp (or step with Previous and Next stop) to
//     change its swatch (or an inline colour no swatch holds), its
//     position, its opacity, and its midpoint: the transition to the next
//     stop.
//   · While no draft is open the drawer follows the definition when it
//     changes elsewhere (an undo, a script). A draft keeps the user's
//     edits and says that the definition changed under it.
//   · Each object's angle, length and start are its placement, edited on
//     the Gradients tab, never here. How many objects use the gradient
//     needs the engine's use counts (a later protocol); until then the
//     drawer says so.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import {
  GradientRamp,
  Icon,
  useCanvasClient,
  useChipPaint,
  useCollectionRead,
  type RampStop,
} from "@paged-media/shell";
import {
  ColorInput,
  ConfirmButton,
  FieldInput,
  FieldSelect,
  IconButton,
  Refusal,
  Segment,
  refusalText,
} from "@paged-media/panel-kit";
import { NumberInput } from "@paged-media/ui";
import { hexToRgb, rgbToHex } from "@paged-media/helpers";
import type {
  GradientDetail,
  Mutation,
  SwatchSummary,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.gradientDefinition", {
  back: "Back to gradients",
  title: "Gradient definition",
  name: "Name",
  type: "Type",
  linear: "Linear",
  radial: "Radial",
  conic: "Conic",
  reverse: "Reverse",
  reverseGradient: "Reverse gradient",
  stopOf: "Stop {n} of {count}",
  previousStop: "Previous stop",
  nextStop: "Next stop",
  swatch: "Swatch",
  inlineColour: "Inline color…",
  stopInlineColour: "Stop {n} inline color",
  position: "Position (%)",
  midpoint: "Midpoint (%)",
  midpointLast: "The last stop has no next stop to blend into.",
  opacity: "Opacity (%)",
  addStop: "Add stop",
  removeStop: "Remove stop",
  keepsTwo: "A gradient keeps at least two stops.",
  usage: "Usage",
  usageWaits:
    "How many objects use this gradient is counted by a later engine version.",
  placementNote: "Angle and length belong to each placement.",
  changedElsewhere:
    "The gradient changed elsewhere since this draft began. Update gradient replaces it with the draft.",
  cancel: "Cancel",
  update: "Update gradient",
  delete: "Delete gradient",
  deleteQuestion: "Delete the gradient {name}?",
  deleteDetails:
    "Objects that use it lose this fill. How many there are waits for the engine's use counts.",
  removed: "This gradient is no longer in the document.",
  loadFailed: "The gradient could not be read.",
  writeFailed: "{name} was not changed: {reason}",
});

const KINDS = [
  { kind: "linear", wire: "Linear", label: M.linear },
  { kind: "radial", wire: "Radial", label: M.radial },
  { kind: "conic", wire: "Conic", label: M.conic },
] as const;

/** The sentinel option value that switches a stop to an inline colour. */
const INLINE = "__inline__";

/** The definition as the drawer edits it. Stops are kept in position
 *  order, as the ramp shows them. */
interface Draft {
  name: string;
  kind: string;
  stops: RampStop[];
}

/** The definition as a draft (the Gradient tool's bar changes one stop of
 *  it and writes it back through `updateGradient`, Direct Layout 09.32). */
export function draftOf(d: GradientDetail): Draft {
  return {
    name: d.name,
    kind: d.kind,
    stops: sortStops(
      d.stops.map((s) => ({
        stopColorRef: s.stopColorRef,
        resolvedRgbHex: s.resolvedRgbHex,
        locationPct: s.locationPct,
        midpointPct: s.midpointPct ?? null,
        opacityPct: s.opacityPct ?? null,
        color: s.color ?? null,
      })),
    ),
  };
}

const sortStops = (stops: readonly RampStop[]) =>
  [...stops].sort((a, b) => a.locationPct - b.locationPct);

const keyOf = (d: Draft | null) => (d ? JSON.stringify(d) : "");

/** One stop as `editGradient` takes it: the swatch or the inline colour,
 *  the midpoint, and the opacity only when it is less than opaque. */
function stopSpec(s: RampStop) {
  const opacity =
    s.opacityPct === null || s.opacityPct === undefined || s.opacityPct >= 100
      ? {}
      : { opacityPct: s.opacityPct };
  return {
    stopColor: s.color ? "" : s.stopColorRef,
    locationPct: s.locationPct,
    midpointPct: s.midpointPct,
    ...opacity,
    ...(s.color ? { color: s.color } : {}),
  };
}

/** The draft as ONE `editGradient` of the whole definition. */
export function updateGradient(id: string, draft: Draft): Mutation {
  return {
    op: "editGradient",
    args: {
      gradientId: id,
      spec: {
        selfId: id,
        name: draft.name,
        kind: KINDS.find((k) => k.kind === draft.kind)?.wire ?? "Linear",
        stops: sortStops(draft.stops).map(stopSpec),
      },
    },
  } as Mutation;
}

export function GradientDefinition({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const swatchRead = useCollectionRead<SwatchSummary>("swatches");
  const swatches = (swatchRead.items ?? []).filter((s) => s.kind !== "none");
  // Each swatch's colour, so a stop given another swatch shows it at once.
  const { previews } = useChipPaint(swatches.map((s) => s.selfId));

  // The shared definition, read again on every change of the document.
  const [shared, setShared] = useState<{
    detail: GradientDetail | null;
    loaded: boolean;
    error: string | null;
  }>({ detail: null, loaded: false, error: null });
  useEffect(() => {
    let live = true;
    const load = () =>
      void client.gradientDetail(id).then(
        (detail) => {
          if (live) setShared({ detail, loaded: true, error: null });
        },
        (err: unknown) => {
          if (live)
            setShared((prev) => ({
              ...prev,
              loaded: true,
              error: err instanceof Error ? err.message : String(err),
            }));
        },
      );
    load();
    const off = onDocumentChange(client, load);
    return () => {
      live = false;
      off();
    };
  }, [client, id]);

  const base = shared.detail ? draftOf(shared.detail) : null;
  // The draft and the definition it started from.
  const [draft, setDraft] = useState<{ from: string; value: Draft } | null>(
    null,
  );
  const shown = draft?.value ?? base;
  const dirty = draft !== null && keyOf(draft.value) !== keyOf(base);
  const changedUnder = draft !== null && draft.from !== keyOf(base);
  const [selected, setSelected] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);

  if (!shared.loaded) {
    return <div data-gradient-definition="loading" aria-busy="true" />;
  }
  if (!shown) {
    return (
      <div className="flex flex-col gap-2" data-gradient-definition="removed">
        <Header title={strings.t(M.title)} onBack={onClose} />
        <div className="text-xs" role="status" style={muted}>
          {shared.error !== null
            ? strings.t(M.loadFailed)
            : strings.t(M.removed)}
        </div>
      </div>
    );
  }

  const at = Math.min(selected, shown.stops.length - 1);
  const stop = shown.stops[at]!;
  const last = at === shown.stops.length - 1;

  /** Change the draft; the selected stop keeps its place after a sort. */
  const edit = (next: Draft, keep: RampStop | null = null) => {
    const stops = sortStops(next.stops);
    setDraft({ from: draft?.from ?? keyOf(base), value: { ...next, stops } });
    if (keep) {
      const i = stops.indexOf(keep);
      if (i >= 0) setSelected(i);
    }
  };
  const replaceStop = (i: number, patch: Partial<RampStop>) => {
    const replaced = { ...shown.stops[i]!, ...patch };
    edit(
      {
        ...shown,
        stops: shown.stops.map((s, j) => (j === i ? replaced : s)),
      },
      i === at ? replaced : null,
    );
  };
  const setSwatch = (value: string) => {
    if (value === INLINE) {
      const hex = stop.resolvedRgbHex;
      replaceStop(at, {
        color: { space: "RGB", value: [...(hexToRgb(hex) ?? [0, 0, 0])] },
        resolvedRgbHex: hex,
      });
      return;
    }
    replaceStop(at, {
      stopColorRef: value,
      color: null,
      resolvedRgbHex: previews.get(value)?.rgbHex ?? stop.resolvedRgbHex,
    });
  };
  const addStop = (pct: number) => {
    const from = stop;
    const added: RampStop = { ...from, locationPct: pct, midpointPct: null };
    edit({ ...shown, stops: [...shown.stops, added] }, added);
  };
  const removeStop = () => {
    if (shown.stops.length <= 2) return;
    edit({ ...shown, stops: shown.stops.filter((_, j) => j !== at) });
    setSelected(Math.max(0, at - 1));
  };
  const reverse = () =>
    edit({
      ...shown,
      stops: shown.stops.map((s, i, all) => ({
        ...s,
        locationPct: 100 - s.locationPct,
        // A midpoint belongs to the segment after its stop; reversed, that
        // segment follows the stop before it.
        midpointPct:
          i > 0 && all[i - 1]!.midpointPct !== null
            ? 100 - all[i - 1]!.midpointPct!
            : null,
      })),
    });

  const update = async () => {
    if (!dirty || !draft) return;
    setFailure(null);
    const reply = await client.mutate(updateGradient(id, draft.value));
    if (reply.kind === "mutationFailed") {
      setFailure(
        strings.t(M.writeFailed, {
          name: draft.value.name,
          reason: refusalText(reply.payload.error),
        }),
      );
      return;
    }
    setDraft(null);
    onClose();
  };
  const cancel = () => {
    setDraft(null);
    onClose();
  };
  const remove = async () => {
    setFailure(null);
    const reply = await client.mutate({
      op: "deleteGradient",
      args: { gradientId: id },
    } as Mutation);
    if (reply.kind === "mutationFailed") {
      setFailure(
        strings.t(M.writeFailed, {
          name: shown.name,
          reason: refusalText(reply.payload.error),
        }),
      );
      return;
    }
    onClose();
  };

  const swatchName = (ref: string) =>
    swatches.find((s) => s.selfId === ref)?.name;
  return (
    <div
      className="flex flex-col gap-3"
      data-gradient-definition={id}
      data-gradient-draft={dirty ? "dirty" : "clean"}
    >
      <Header title={strings.t(M.title)} onBack={cancel} />
      <label className="flex items-center gap-2 text-xs">
        <span className="flex-1">{strings.t(M.name)}</span>
        <FieldInput
          data-gradient-name=""
          value={shown.name}
          onChange={(e) => edit({ ...shown, name: e.target.value })}
          style={fieldStyle}
        />
      </label>
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-label={strings.t(M.type)}
          className="inline-flex flex-1 overflow-hidden rounded-[6px] border border-input"
          data-gradient-type=""
        >
          {KINDS.map((k, i) => {
            const active = shown.kind === k.kind;
            return (
              <Segment
                key={k.kind}
                pressed={active}
                data-gradient-kind={k.kind}
                onClick={() => edit({ ...shown, kind: k.kind })}
                className="flex-1 text-xs h-[27px] border-0 cursor-pointer"
                style={{
                  borderRight:
                    i < KINDS.length - 1
                      ? "1px solid var(--pg-border)"
                      : "none",
                  background: active
                    ? "var(--pg-selected-ref)"
                    : "var(--pg-panel)",
                  color: active
                    ? "var(--pg-selected-ref-fg)"
                    : "var(--pg-text-secondary)",
                }}
              >
                {strings.t(k.label)}
              </Segment>
            );
          })}
        </div>
        <IconButton
          label={strings.t(M.reverseGradient)}
          data-action="reverse-gradient"
          title={strings.t(M.reverse)}
          onClick={reverse}
          style={iconButton}
        >
          <Icon name="ui-return" size={14} />
        </IconButton>
      </div>

      <GradientRamp
        stops={shown.stops}
        kind={shown.kind}
        stopName={swatchName}
        selectedIndex={at}
        onSelectStop={setSelected}
        onMoveStop={(i, pct) => replaceStop(i, { locationPct: pct })}
        onMoveMidpoint={(i, pct) => replaceStop(i, { midpointPct: pct })}
        onAddStop={addStop}
      />

      <div
        className="flex flex-col gap-2 text-xs"
        data-gradient-stop={at}
        data-inline={stop.color ? "true" : undefined}
      >
        <div className="flex items-center gap-2">
          <IconButton
            label={strings.t(M.previousStop)}
            data-action="previous-stop"
            disabled={at === 0}
            onClick={() => setSelected(at - 1)}
            style={iconButton}
          >
            <Icon name="ui-chevron-left" size={14} />
          </IconButton>
          <span className="flex-1" data-gradient-stop-label="">
            {strings.t(M.stopOf, { n: at + 1, count: shown.stops.length })}
          </span>
          <IconButton
            label={strings.t(M.nextStop)}
            data-action="next-stop"
            disabled={last}
            onClick={() => setSelected(at + 1)}
            style={iconButton}
          >
            <Icon name="ui-chevron-right" size={14} />
          </IconButton>
        </div>
        <label className="flex items-center gap-2">
          <span className="flex-1">{strings.t(M.swatch)}</span>
          <span
            aria-hidden
            style={{ ...chip, background: stop.resolvedRgbHex }}
          />
          <FieldSelect
            data-gradient-stop-swatch=""
            value={stop.color ? INLINE : stop.stopColorRef}
            onChange={(e) => setSwatch(e.target.value)}
            style={fieldStyle}
          >
            {!stop.color &&
              !swatches.some((s) => s.selfId === stop.stopColorRef) && (
                <option value={stop.stopColorRef}>
                  {swatchName(stop.stopColorRef) ?? stop.stopColorRef}
                </option>
              )}
            {swatches.map((s) => (
              <option key={s.selfId} value={s.selfId}>
                {s.name}
              </option>
            ))}
            <option value={INLINE}>{strings.t(M.inlineColour)}</option>
          </FieldSelect>
          {stop.color ? (
            <ColorInput
              compact
              ariaLabel={strings.t(M.stopInlineColour, { n: at + 1 })}
              data-stop-inline-colour=""
              value={rgbToHex(stop.color.value)}
              onChange={(hex) =>
                replaceStop(at, {
                  color: {
                    space: "RGB",
                    value: [...(hexToRgb(hex) ?? [0, 0, 0])],
                  },
                  resolvedRgbHex: hex,
                })
              }
            />
          ) : null}
        </label>
        <Row label={strings.t(M.position)}>
          <NumberInput
            value={Math.round(stop.locationPct * 100) / 100}
            min={0}
            max={100}
            precision={0}
            aria-label={strings.t(M.position)}
            inputAttributes={{ "data-gradient-stop-position": "" }}
            onChange={() => {}}
            onCommit={(v) =>
              replaceStop(at, { locationPct: Math.max(0, Math.min(100, v)) })
            }
          />
        </Row>
        <Row
          label={strings.t(M.midpoint)}
          title={last ? strings.t(M.midpointLast) : undefined}
        >
          <NumberInput
            value={stop.midpointPct ?? 50}
            min={0}
            max={100}
            precision={0}
            disabled={last}
            aria-label={strings.t(M.midpoint)}
            inputAttributes={{ "data-gradient-stop-midpoint": "" }}
            onChange={() => {}}
            onCommit={(v) =>
              replaceStop(at, {
                midpointPct: Math.max(0, Math.min(100, v)),
              })
            }
          />
        </Row>
        <Row label={strings.t(M.opacity)}>
          <NumberInput
            value={stop.opacityPct ?? 100}
            min={0}
            max={100}
            precision={0}
            aria-label={strings.t(M.opacity)}
            inputAttributes={{ "data-gradient-stop-opacity": "" }}
            onChange={() => {}}
            onCommit={(v) => {
              const pct = Math.max(0, Math.min(100, Math.round(v)));
              replaceStop(at, { opacityPct: pct >= 100 ? null : pct });
            }}
          />
        </Row>
        <div className="flex gap-2">
          <button
            type="button"
            data-action="add-stop"
            onClick={() => {
              const next = shown.stops[at + 1];
              addStop(
                next
                  ? (stop.locationPct + next.locationPct) / 2
                  : Math.min(100, stop.locationPct),
              );
            }}
            style={buttonStyle}
          >
            {strings.t(M.addStop)}
          </button>
          <button
            type="button"
            data-action="remove-stop"
            disabled={shown.stops.length <= 2}
            title={shown.stops.length <= 2 ? strings.t(M.keepsTwo) : undefined}
            onClick={removeStop}
            style={buttonStyle}
          >
            {strings.t(M.removeStop)}
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-1 text-xs" data-gradient-usage="gated">
        <span style={muted}>{strings.t(M.usage)}</span>
        <span>{strings.t(M.usageWaits)}</span>
        <span style={muted}>{strings.t(M.placementNote)}</span>
      </div>
      {changedUnder && (
        <div
          className="text-xs"
          role="note"
          data-gradient-changed-elsewhere=""
          style={{ color: "var(--status-review)" }}
        >
          {strings.t(M.changedElsewhere)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-action="gradient-cancel"
          onClick={cancel}
          style={buttonStyle}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-action="gradient-update"
          disabled={!dirty}
          onClick={() => void update()}
          style={dirty ? primaryStyle : buttonStyle}
        >
          {strings.t(M.update)}
        </button>
        <ConfirmButton
          label={strings.t(M.delete)}
          data-action="delete-gradient"
          question={strings.t(M.deleteQuestion, { name: shown.name })}
          details={strings.t(M.deleteDetails)}
          target={id}
          recheck={() => (shared.detail ? null : strings.t(M.removed))}
          onConfirm={() => void remove()}
          style={buttonStyle}
        />
      </div>
      <Refusal text={failure} attr="data-gradient-write-error" />
    </div>
  );
}

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  const strings = useStrings();
  return (
    <div className="flex items-center gap-2">
      <IconButton
        label={strings.t(M.back)}
        data-action="gradient-back"
        onClick={onBack}
        style={iconButton}
      >
        <Icon name="ui-chevron-left" size={14} />
      </IconButton>
      <span className="text-xs font-medium">{title}</span>
    </div>
  );
}

function Row({
  label,
  title,
  children,
}: {
  label: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2" title={title}>
      <span className="flex-1">{label}</span>
      {children}
    </div>
  );
}

const muted: CSSProperties = { color: "var(--pg-text-secondary)" };

const chip: CSSProperties = {
  display: "inline-block",
  width: 16,
  height: 16,
  borderRadius: 3,
  border: "1px solid var(--pg-field-outline)",
  flexShrink: 0,
};

const fieldStyle: CSSProperties = {
  height: 26,
  minWidth: 0,
  width: 140,
  padding: "0 6px",
  borderRadius: "var(--density-field-radius, 4px)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
};

const iconButton: CSSProperties = {
  width: 28,
  height: 28,
  borderRadius: "var(--density-field-radius, 4px)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-panel)",
  color: "var(--pg-text-secondary)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

const buttonStyle: CSSProperties = {
  height: 28,
  padding: "0 10px",
  borderRadius: "var(--density-field-radius, 4px)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: "1px solid var(--pg-focus)",
  background: "var(--pg-focus)",
  color: "var(--pg-selected-ref-fg)",
};
