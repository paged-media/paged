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

// Grid spacing, Smart guides and Snapping (the brief's 12.17 – 12.19):
// the view toggles (session scoped, the View menu's own) and the guides
// and grid preferences (`paged.viewPreferences`), each field validated in
// place. A measurement reads in the document unit and the editor's
// decimal separator, and accepts any unit typed with it ("0,125 in").

import { useState, type CSSProperties } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  decimalSeparator,
  lengthIn,
  parseLengthText,
  useDocumentUnit,
} from "@paged-media/ui";

import { gridStep, type ViewPreferences } from "../../state/view-preferences";
import { directoryEntry, entryLabel } from "../directory";
import { PageNote, SettingRow, Toggle } from "../rows";
import { useSetting } from "../use-bindings";
import { primaryKeyLabel } from "./shortcuts";

export const GUIDES = defineMessages("settings.guides", {
  gridEvery: "Gridline every",
  subdivisions: "Subdivisions",
  snapStep: "Snap step · {step}",
  minorSuppressed:
    "At low zoom the minor lines are left out where they would crowd; the snap step stays.",
  invalidLength: "Enter a length greater than zero, such as 72 pt or 1 in.",
  invalidSubdivisions: "Enter a whole number from 1 to 100.",
  angleGuides: "Construction guides at 45° and 135°",
  customAngle: "Another construction angle",
  invalidAngle: "Enter an angle from 0° to 359°.",
  spacing: "Equal gaps",
  intersections: "Intersections",
  measurementLabels: "Measurement labels",
  offNote:
    "Smart guides are off. These choices are kept; turn them on here or with View ▸ Smart guides.",
  rotateSnap: "Rotation snaps to other objects' angles",
  rotateNote: "Rotation snapping works with Smart guides on or off.",
  tolerance: "Capture distance",
  invalidTolerance: "Enter a distance from 1 to 20 px.",
  bypass: "Hold {key} while dragging to bypass snapping.",
  samplePreview: "Preview",
});

type Prefs = ViewPreferences;

/** A number as the editor's language writes it, with no grouping. */
function numberText(n: number, locale: string): string {
  const s = String(n);
  return decimalSeparator(locale) === "," ? s.replace(".", ",") : s;
}

/** A text field that commits on Enter or blur, explains a refused value
 *  in place and keeps the last valid one. */
function ValidatedField({
  id,
  label,
  shown,
  parse,
  error,
  onCommit,
  width = 96,
}: {
  id: string;
  label: string;
  /** The current value as text. */
  shown: string;
  /** The value of a typed text, or null when it is not one. */
  parse: (text: string) => number | null;
  error: string;
  onCommit: (value: number) => void;
  width?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const errorId = `${id}-error`;
  const commit = () => {
    if (draft === null) return;
    const v = parse(draft);
    if (v === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(null);
    onCommit(v);
  };
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 2 }}>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        data-setting-control={id}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        value={draft ?? shown}
        onChange={(e) => {
          setDraft(e.currentTarget.value);
          setInvalid(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        style={{ ...fieldStyle, width }}
      />
      {invalid && (
        <span
          id={errorId}
          role="alert"
          data-field-error={id}
          style={errorStyle}
        >
          {error}
        </span>
      )}
    </span>
  );
}

function usePrefs(): [Prefs | undefined, (patch: Partial<Prefs>) => void] {
  const [prefs, set] = useSetting<Prefs>("paged.viewPreferences");
  return [prefs, (patch) => prefs && set({ ...prefs, ...patch })];
}

function useToggle(id: string): [boolean, (on: boolean) => void] {
  return useSetting<boolean>(id);
}

function ToggleRow({ id, label }: { id: string; label?: string }) {
  const [on, set] = useToggle(id);
  if (on === undefined) return null;
  return (
    <SettingRow id={id} label={label}>
      <Toggle id={id} label={label ?? id} checked={on} onChange={set} />
    </SettingRow>
  );
}

export function GridPage() {
  const strings = useStrings();
  const t = strings.t;
  const unit = useDocumentUnit();
  const [prefs, patch] = usePrefs();
  const lengthText = (pt: number) =>
    `${numberText(lengthIn(pt, unit), strings.locale)} ${unit}`;
  return (
    <>
      <ToggleRow id="view.showGrid" label={label(strings, "view.showGrid")} />
      <ToggleRow
        id="view.snapToGrid"
        label={label(strings, "view.snapToGrid")}
      />
      {prefs && (
        <>
          <SettingRow id="paged.viewPreferences" label={t(GUIDES.gridEvery)}>
            <ValidatedField
              id="paged.viewPreferences"
              label={t(GUIDES.gridEvery)}
              shown={lengthText(prefs.gridEvery)}
              parse={(text) => {
                const pt = parseLengthText(text, unit);
                return pt !== null && Number.isFinite(pt) && pt > 0 ? pt : null;
              }}
              error={t(GUIDES.invalidLength)}
              onCommit={(gridEvery) => patch({ gridEvery })}
            />
          </SettingRow>
          <SettingRow
            id="paged.viewPreferences.subdivisions"
            label={t(GUIDES.subdivisions)}
            detail={
              <span data-snap-step="">
                {t(GUIDES.snapStep, { step: lengthText(gridStep(prefs)) })}
              </span>
            }
          >
            <ValidatedField
              id="paged.viewPreferences.subdivisions"
              label={t(GUIDES.subdivisions)}
              shown={String(prefs.gridSubdivisions)}
              parse={(text) => {
                const n = Number(text.trim());
                return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
              }}
              error={t(GUIDES.invalidSubdivisions)}
              onCommit={(gridSubdivisions) => patch({ gridSubdivisions })}
              width={64}
            />
          </SettingRow>
        </>
      )}
      <PageNote>{t(GUIDES.minorSuppressed)}</PageNote>
    </>
  );
}

export function SmartGuidesPage() {
  const strings = useStrings();
  const t = strings.t;
  const [on] = useToggle("view.smartGuides");
  const [prefs, patch] = usePrefs();
  const angle = prefs?.customAngle ?? null;
  return (
    <>
      <ToggleRow
        id="view.smartGuides"
        label={label(strings, "view.smartGuides")}
      />
      {on === false && (
        <p data-smart-guides-off="" style={noteStyle}>
          {t(GUIDES.offNote)}
        </p>
      )}
      {prefs && (
        <>
          <PrefToggle
            field="angleGuides"
            label={t(GUIDES.angleGuides)}
            prefs={prefs}
            patch={patch}
          />
          <SettingRow
            id="paged.viewPreferences.customAngle"
            label={t(GUIDES.customAngle)}
            detail={<AngleRay angle={angle} />}
          >
            <ValidatedField
              id="paged.viewPreferences.customAngle"
              label={t(GUIDES.customAngle)}
              shown={
                angle === null ? "" : `${numberText(angle, strings.locale)}°`
              }
              parse={(text) => {
                const s = text.trim().replace("°", "").replace(",", ".");
                if (s === "") return Number.NaN; // none
                const n = Number(s);
                return Number.isFinite(n) && n >= 0 && n < 360 ? n : null;
              }}
              error={t(GUIDES.invalidAngle)}
              onCommit={(n) =>
                patch({ customAngle: Number.isNaN(n) ? null : n })
              }
              width={72}
            />
          </SettingRow>
          <PrefToggle
            field="spacing"
            label={t(GUIDES.spacing)}
            prefs={prefs}
            patch={patch}
          />
          <PrefToggle
            field="intersections"
            label={t(GUIDES.intersections)}
            prefs={prefs}
            patch={patch}
          />
          <PrefToggle
            field="measurementLabels"
            label={t(GUIDES.measurementLabels)}
            prefs={prefs}
            patch={patch}
          />
        </>
      )}
    </>
  );
}

export function SnappingPage() {
  const strings = useStrings();
  const t = strings.t;
  const [prefs, patch] = usePrefs();
  return (
    <>
      <ToggleRow
        id="view.snapToPoints"
        label={label(strings, "view.snapToPoints")}
      />
      {prefs && (
        <>
          <SettingRow
            id="paged.viewPreferences.tolerancePx"
            label={t(GUIDES.tolerance)}
            detail={
              <>
                <svg
                  width={48}
                  height={48}
                  aria-label={t(GUIDES.samplePreview)}
                  data-capture-preview={prefs.tolerancePx}
                >
                  <circle
                    cx={24}
                    cy={24}
                    r={Math.min(22, prefs.tolerancePx)}
                    fill="none"
                    stroke="var(--pg-focus)"
                  />
                  <circle
                    cx={24}
                    cy={24}
                    r={1.5}
                    fill="var(--pg-text-primary)"
                  />
                </svg>
                <div>{t(GUIDES.bypass, { key: primaryKeyLabel() })}</div>
              </>
            }
          >
            <ValidatedField
              id="paged.viewPreferences.tolerancePx"
              label={t(GUIDES.tolerance)}
              shown={`${numberText(prefs.tolerancePx, strings.locale)} px`}
              parse={(text) => {
                const n = Number(
                  text
                    .trim()
                    .replace(/\s*px$/i, "")
                    .replace(",", "."),
                );
                return Number.isFinite(n) && n >= 1 && n <= 20 ? n : null;
              }}
              error={t(GUIDES.invalidTolerance)}
              onCommit={(tolerancePx) => patch({ tolerancePx })}
              width={72}
            />
          </SettingRow>
          <PrefToggle
            field="rotateSnap"
            label={t(GUIDES.rotateSnap)}
            prefs={prefs}
            patch={patch}
            detail={t(GUIDES.rotateNote)}
          />
        </>
      )}
    </>
  );
}

function PrefToggle({
  field,
  label: text,
  prefs,
  patch,
  detail,
}: {
  field:
    | "angleGuides"
    | "spacing"
    | "intersections"
    | "measurementLabels"
    | "rotateSnap";
  label: string;
  prefs: Prefs;
  patch: (p: Partial<Prefs>) => void;
  detail?: string;
}) {
  const id = `paged.viewPreferences.${field}`;
  return (
    <SettingRow id={id} label={text} detail={detail}>
      <Toggle
        id={id}
        label={text}
        checked={prefs[field]}
        onChange={(on) => patch({ [field]: on })}
      />
    </SettingRow>
  );
}

/** The custom construction angle as a ray from a point. */
function AngleRay({ angle }: { angle: number | null }) {
  if (angle === null) return null;
  const rad = (angle * Math.PI) / 180;
  return (
    <svg width={56} height={56} data-angle-ray={angle} aria-hidden="true">
      <line x1={4} y1={52} x2={4 + 48} y2={52} stroke="var(--pg-border)" />
      <line
        x1={4}
        y1={52}
        x2={4 + 48 * Math.cos(rad)}
        y2={52 - 48 * Math.sin(rad)}
        stroke="var(--pg-focus)"
      />
    </svg>
  );
}

function label(strings: ReturnType<typeof useStrings>, id: string): string {
  const entry = directoryEntry(id);
  return entry ? entryLabel(strings, entry) : id;
}

const fieldStyle: CSSProperties = {
  height: "var(--density-row-h)",
  padding: "0 6px",
  borderRadius: "var(--density-field-radius)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
};

const errorStyle: CSSProperties = {
  fontSize: 11,
  color: "var(--pg-destructive)",
};

const noteStyle: CSSProperties = {
  margin: "4px 0",
  fontSize: 11,
  color: "var(--pg-text-secondary)",
};
