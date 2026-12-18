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

// The output exceptions and the path semantics of the selection, as the
// Properties inspector's Output and Paths sections and the Attributes
// panel show them (Direct Layout 22.03, ADR 1248): one component each, so
// the inspector and the panel are the same controls.
//
//   Output   Exclude from output (`frameNonprinting`), Overprint fill and
//            Overprint stroke (W2.3), what an overprinting stroke does, a
//            door to Overprint preview, and the item's layer visibility —
//            which controls the editing view, never the output policy.
//   Paths    the fill rule (engine ADR 1006) and Reverse path direction
//            (paged.draw's command, invoked by id).
//
// Every switch is an object-model field (ADR 323): one write over the
// selection, one undo step, read back through the same field.

import {
  Icon,
  ObjectFieldFrame,
  TogglePill,
  useCollection,
  useObjectBinding,
  useObjectModel,
  useRegistries,
  useRegistryView,
  useSelection,
  type ObjectField,
} from "@paged-media/shell";
import type { Value } from "@paged-media/client";
import { Segment } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.outputSection", {
  printAndExport: "Print and export",
  exclude: "Exclude from output",
  overprintFill: "Overprint fill",
  overprintStroke: "Overprint stroke",
  strokeOverprints: "These strokes print over the ink beneath them.",
  fillOverprints: "This fill prints over the ink beneath it.",
  previewOverprint: "Preview overprint",
  layer: "Layer",
  layerVisibility: "Layer visibility",
  layerVisibilityNote:
    "Layer visibility changes what you see while editing, not what prints.",
  fillRule: "Fill rule",
  nonZero: "Use non-zero fill rule",
  evenOdd: "Use even-odd fill rule",
  reversePath: "Reverse path direction",
  badgeExcluded: "Excluded",
  badgeOverprint: "Overprint",
});

/** paged.draw's Reverse Path Direction (draw-bundle
 *  `commands/reverse-path.ts`): it reverses every contour of every
 *  selected path in one undo step. */
export const REVERSE_PATH_COMMAND_ID =
  "media.paged.draw.command.reversePathDirection";

/** View ▸ Overprint preview (view-commands.ts), invoked by id. */
const OVERPRINT_PREVIEW_COMMAND_ID = "paged.view.overprintPreview";

/** The two values of `frameFillRule` (engine ADR 1006). */
const FILL_RULES = [
  { value: "NonZero", glyph: "ui-fill-rule-nonzero", label: "nonZero" },
  { value: "EvenOdd", glyph: "ui-fill-rule-evenodd", label: "evenOdd" },
] as const;

export const OUTPUT_BINDINGS = {
  nonprinting: { scope: "element" as const, path: "frameNonprinting" },
  overprintFill: { scope: "element" as const, path: "frameOverprintFill" },
  overprintStroke: { scope: "element" as const, path: "frameOverprintStroke" },
  fillRule: { scope: "element" as const, path: "frameFillRule" },
  layer: { scope: "element" as const, path: "itemLayer" },
};

export function unwrapBool(v: Value | null): boolean | null {
  if (!v) return null;
  if (v.type !== "bool") return null;
  return v.value as boolean;
}

function unwrapText(v: Value | null): string | null {
  if (!v) return null;
  if (v.type !== "text") return null;
  return v.value as string;
}

/** The output exceptions the selection carries, as the inspector badges
 *  them on the Output section's header (shown while it is closed too). */
export function useOutputBadges(): string[] {
  const strings = useStrings();
  const np = unwrapBool(useObjectBinding(OUTPUT_BINDINGS.nonprinting).value);
  const fill = unwrapBool(
    useObjectBinding(OUTPUT_BINDINGS.overprintFill).value,
  );
  const stroke = unwrapBool(
    useObjectBinding(OUTPUT_BINDINGS.overprintStroke).value,
  );
  return [
    ...(np ? [strings.t(M.badgeExcluded)] : []),
    ...(fill || stroke ? [strings.t(M.badgeOverprint)] : []),
  ];
}

/** The fill-rule toggle: two joined segments, one per rule, the active
 *  one pressed. A mixed selection presses neither; a selection with no
 *  write path (nothing selected, a kind without an outline) disables
 *  both. */
function FillRuleRow({ field }: { field: ObjectField }) {
  const strings = useStrings();
  const rule = unwrapText(field.value);
  // An unset rule reads as the engine's default.
  const current = rule === "" ? "NonZero" : rule;
  const inert = field.onCommit == null;
  return (
    <ObjectFieldFrame field={field}>
      <div
        className="flex items-center justify-between py-[6px]"
        data-fill-rule-row=""
        data-mixed={current === null ? "" : undefined}
      >
        <span className="text-xs" style={{ color: "var(--pg-fg)" }}>
          {strings.t(M.fillRule)}
        </span>
        <div
          role="group"
          aria-label={strings.t(M.fillRule)}
          className="inline-flex overflow-hidden rounded-[6px] border border-input"
          style={{ opacity: inert ? 0.55 : 1 }}
        >
          {FILL_RULES.map((opt, i) => {
            const active = current === opt.value;
            const label = strings.t(M[opt.label]);
            return (
              <Segment
                key={opt.value}
                pressed={active}
                disabled={inert}
                data-fill-rule={opt.value}
                aria-label={label}
                title={label}
                className="flex h-[26px] w-[32px] cursor-pointer items-center justify-center border-0 disabled:cursor-default"
                style={{
                  borderRight:
                    i < FILL_RULES.length - 1
                      ? "1px solid var(--pg-border)"
                      : "none",
                  background: active
                    ? "var(--chrome-slot-active)"
                    : "var(--pg-bg)",
                  color: active
                    ? "var(--chrome-icon-active)"
                    : "var(--pg-muted-fg)",
                }}
                onClick={() => {
                  if (active) return;
                  field.onCommit?.({ type: "text", value: opt.value } as Value);
                }}
              >
                <Icon name={opt.glyph} size={15} />
              </Segment>
            );
          })}
        </div>
      </div>
    </ObjectFieldFrame>
  );
}

/** Reverse Path Direction: paged.draw's command, invoked by id. */
function ReversePathButton() {
  const strings = useStrings();
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const { elementSelection } = useSelection();
  const available =
    commands.get(REVERSE_PATH_COMMAND_ID) !== undefined &&
    (commands.offered?.(REVERSE_PATH_COMMAND_ID) ?? true);
  return (
    <div className="flex justify-end pb-1 pt-[2px]">
      <button
        type="button"
        data-reverse-path=""
        disabled={!available || elementSelection.length === 0}
        onClick={() => {
          void registries.commands.invoke(REVERSE_PATH_COMMAND_ID);
        }}
        className="h-[26px] rounded-[6px] border border-input px-2 text-[11px] disabled:opacity-55"
      >
        {strings.t(M.reversePath)}
      </button>
    </div>
  );
}

function CheckRow({
  field,
  row,
  label,
  on,
  mixed,
  seam,
  disabled,
  onToggle,
}: {
  field: ObjectField;
  /** The row's name for tests (English); `label` is what it shows. */
  row: string;
  label: string;
  on: boolean;
  mixed?: boolean;
  seam?: boolean;
  disabled?: boolean;
  onToggle?: (next: boolean) => void;
}) {
  return (
    <ObjectFieldFrame field={field}>
      <label
        className="flex items-center justify-between py-[6px]"
        data-check-row={row}
        data-seam={seam ? "true" : undefined}
      >
        <span className="text-xs" style={{ color: "var(--pg-fg)" }}>
          {label}
        </span>
        <TogglePill
          checked={on}
          mixed={mixed}
          disabled={seam || disabled}
          onToggle={onToggle}
        />
      </label>
    </ObjectFieldFrame>
  );
}

/** One bool field as a switch row. */
function BoolRow({
  field,
  row,
  label,
}: {
  field: ObjectField;
  row: string;
  label: string;
}) {
  const on = unwrapBool(field.value);
  return (
    <CheckRow
      field={field}
      row={row}
      label={label}
      on={on === true}
      mixed={on === null}
      disabled={field.onCommit == null}
      onToggle={(next) => {
        field.onCommit?.({ type: "bool", value: next } as Value);
      }}
    />
  );
}

/** View ▸ Overprint preview, from where an overprint is set. */
function OverprintPreviewButton() {
  const strings = useStrings();
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  if (commands.get(OVERPRINT_PREVIEW_COMMAND_ID) === undefined) return null;
  return (
    <div className="flex justify-end pb-1 pt-[2px]">
      <button
        type="button"
        data-overprint-preview=""
        onClick={() => {
          void registries.commands.invoke(OVERPRINT_PREVIEW_COMMAND_ID);
        }}
        className="h-[26px] rounded-[6px] border border-input px-2 text-[11px]"
      >
        {strings.t(M.previewOverprint)}
      </button>
    </div>
  );
}

interface LayerRow {
  selfId: string;
  name?: string | null;
  visible?: boolean;
}

/** The selection's layer and whether it shows: one layer for all of it,
 *  else nothing to say. Its switch hides or shows the layer while editing
 *  (`layerVisible`, one undo step); the output exceptions stay as set. */
function LayerVisibilityRow() {
  const strings = useStrings();
  const model = useObjectModel();
  const field = useObjectBinding(OUTPUT_BINDINGS.layer);
  const layers = useCollection<LayerRow>("layers");
  const layerId = unwrapText(field.value);
  const layer = layerId
    ? (layers?.find((l) => l.selfId === layerId) ?? null)
    : null;
  if (!layer) return null;
  const visible = layer.visible !== false;
  return (
    <div data-output-layer={layer.selfId}>
      <label
        className="flex items-center justify-between py-[6px]"
        data-check-row="Layer visibility"
      >
        <span className="text-xs" style={{ color: "var(--pg-fg)" }}>
          {strings.t(M.layerVisibility)}
          {layer.name ? (
            <span style={{ color: "var(--pg-muted-fg)" }}>
              {` · ${layer.name}`}
            </span>
          ) : null}
        </span>
        <TogglePill
          checked={visible}
          disabled={!model}
          onToggle={(next) => {
            void model?.objects.set(
              `layer:${layer.selfId}`,
              "layerVisible",
              next,
              { label: "layerVisible" },
            );
          }}
        />
      </label>
      <div
        className="pb-1 text-[11px]"
        style={{ color: "var(--pg-muted-fg)" }}
        data-output-layer-note=""
      >
        {strings.t(M.layerVisibilityNote)}
      </div>
    </div>
  );
}

/** Properties ▸ Output: what the selection does in print and export. */
export function OutputSection({ layer = true }: { layer?: boolean }) {
  const strings = useStrings();
  const np = useObjectBinding(OUTPUT_BINDINGS.nonprinting);
  const fill = useObjectBinding(OUTPUT_BINDINGS.overprintFill);
  const stroke = useObjectBinding(OUTPUT_BINDINGS.overprintStroke);
  const strokeOn = unwrapBool(stroke.value) === true;
  const fillOn = unwrapBool(fill.value) === true;
  return (
    <div className="flex flex-col" data-output-section="">
      <div className="pg-label mb-1">{strings.t(M.printAndExport)}</div>
      <BoolRow field={np} row="Nonprinting" label={strings.t(M.exclude)} />
      <BoolRow
        field={fill}
        row="Overprint fill"
        label={strings.t(M.overprintFill)}
      />
      <BoolRow
        field={stroke}
        row="Overprint stroke"
        label={strings.t(M.overprintStroke)}
      />
      {strokeOn || fillOn ? (
        <div
          className="pb-1 text-[11px]"
          style={{ color: "var(--pg-muted-fg)" }}
          data-overprint-note=""
        >
          {strokeOn
            ? strings.t(M.strokeOverprints)
            : strings.t(M.fillOverprints)}
        </div>
      ) : null}
      <OverprintPreviewButton />
      {layer ? <LayerVisibilityRow /> : null}
    </div>
  );
}

/** Properties ▸ Paths: the fill rule and the path's direction. */
export function PathsSection() {
  const fillRule = useObjectBinding(OUTPUT_BINDINGS.fillRule);
  return (
    <div className="flex flex-col" data-paths-section="">
      <FillRuleRow field={fillRule} />
      <ReversePathButton />
    </div>
  );
}
