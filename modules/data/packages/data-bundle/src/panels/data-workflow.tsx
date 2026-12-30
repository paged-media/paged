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

// Data ADR 566 — the Bindings panel's three new parts: the workflow as six
// steps, the record scrubber, and the outlier finder (the UX strategy's
// §7.5). Each is a plain component over props; the panel wires them to the
// session.

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { readThroughWall, type WallReadOptions } from "@paged-media/helpers";
import type { NumericFieldProps } from "@paged-media/plugin-api";
import { Slider } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { WORKFLOW } from "../messages";
import { ratioText, type MissingPicture, type Outlier } from "../outliers";
import {
  WORKFLOW_STEPS,
  type WorkflowStepId,
  type WorkflowStepState,
} from "../workflow";

const STEP_LABEL = {
  connect: WORKFLOW.connect,
  records: WORKFLOW.records,
  bind: WORKFLOW.bind,
  preview: WORKFLOW.preview,
  validate: WORKFLOW.validate,
  publish: WORKFLOW.publish,
} as const;
const MISSING_PICTURE = {
  consent: WORKFLOW.outlierNoConsent,
  wall: WORKFLOW.outlierWall,
  unreachable: WORKFLOW.outlierUnreachable,
} as const;
const STEP_HINT = {
  connect: WORKFLOW.connectHint,
  records: WORKFLOW.recordsHint,
  bind: WORKFLOW.bindHint,
  preview: WORKFLOW.previewHint,
  validate: WORKFLOW.validateHint,
  publish: WORKFLOW.publishHint,
} as const;

export function WorkflowSteps({
  states,
  onGo,
  selected,
  controls,
}: {
  states: Record<WorkflowStepId, WorkflowStepState>;
  onGo(step: WorkflowStepId): void;
  /** The step shown (the data workspace, editor ADR 1245): the steps are
   *  then its tabs, moved between with the arrow keys, Home and End. */
  selected?: WorkflowStepId;
  /** The id of the element the tabs show the step in; each tab's own id is
   *  `<controls>-tab-<step>`. */
  controls?: string;
}) {
  const { t } = useStrings();
  const tabs = selected !== undefined;
  const move = (from: WorkflowStepId, key: string): WorkflowStepId | null => {
    const at = WORKFLOW_STEPS.indexOf(from);
    const last = WORKFLOW_STEPS.length - 1;
    if (key === "ArrowRight") return WORKFLOW_STEPS[at === last ? 0 : at + 1]!;
    if (key === "ArrowLeft") return WORKFLOW_STEPS[at === 0 ? last : at - 1]!;
    if (key === "Home") return WORKFLOW_STEPS[0]!;
    if (key === "End") return WORKFLOW_STEPS[last]!;
    return null;
  };
  return (
    <ol
      data-data-workflow=""
      role={tabs ? "tablist" : undefined}
      aria-label={t(WORKFLOW.title)}
      style={steps}
    >
      {WORKFLOW_STEPS.map((id, i) => {
        const state = states[id];
        const chosen = tabs && selected === id;
        return (
          <li
            key={id}
            role={tabs ? "presentation" : undefined}
            style={{ display: "flex", alignItems: "center" }}
          >
            {i > 0 ? (
              <span aria-hidden="true" style={arrow}>
                →
              </span>
            ) : null}
            <button
              type="button"
              id={tabs && controls ? `${controls}-tab-${id}` : undefined}
              role={tabs ? "tab" : undefined}
              aria-selected={tabs ? chosen : undefined}
              aria-controls={tabs ? controls : undefined}
              tabIndex={tabs ? (chosen ? 0 : -1) : undefined}
              data-data-step={id}
              data-state={state}
              data-selected={chosen ? "" : undefined}
              aria-current={!tabs && state === "current" ? "step" : undefined}
              title={t(STEP_HINT[id])}
              onClick={() => onGo(id)}
              onKeyDown={
                tabs
                  ? (e) => {
                      const next = move(id, e.key);
                      if (next === null) return;
                      e.preventDefault();
                      onGo(next);
                      e.currentTarget.parentElement?.parentElement
                        ?.querySelector<HTMLElement>(
                          `[data-data-step="${next}"]`,
                        )
                        ?.focus();
                    }
                  : undefined
              }
              style={{
                ...step,
                ...STEP_LOOK[state],
                ...(chosen ? SELECTED : {}),
              }}
            >
              {state === "done" ? "✓ " : state === "attention" ? "⚠ " : ""}
              {t(STEP_LABEL[id])}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Wait this long after the slider stops before previewing (each preview
 *  writes the document). */
const SCRUB_MS = 140;

export function RecordScrubber({
  index,
  total,
  canRun,
  onPreview,
  NumericField,
  message,
  picture = null,
  onPlace,
}: {
  /** The record shown, 0-based. */
  index: number;
  total: number;
  /** A query is picked (before it ran, Next runs it). */
  canRun: boolean;
  onPreview(record: number): void;
  NumericField: React.ComponentType<NumericFieldProps>;
  message: string | null;
  /** Data ADR 569: the record shown, drawn on a copy of the page in view
   *  (an image URL), with the stories it would newly leave overset. */
  picture?: { record: number; url: string; overset: number } | null;
  /** Write the record shown into the document. */
  onPlace?: () => void;
}) {
  const { t } = useStrings();
  const [scrub, setScrub] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const shown = scrub ?? index;
  return (
    <div data-testid="preview-stepper" style={column}>
      <div className="pg-row">
        <strong style={{ fontSize: "var(--dock-text, 14px)" }}>
          {t(WORKFLOW.previewRecord)}
        </strong>
        <span data-testid="preview-position" className="pg-panel-note">
          {total === 0
            ? t(WORKFLOW.noRecords)
            : t(WORKFLOW.position, { n: shown + 1, total })}
        </span>
      </div>
      <div className="pg-row">
        <button
          type="button"
          data-data-scrub="previous"
          title={t(WORKFLOW.previousTitle)}
          disabled={total === 0 || index <= 0}
          onClick={() => onPreview(index - 1)}
        >
          {t(WORKFLOW.previous)}
        </button>
        <Slider
          data-data-scrubber=""
          aria-label={t(WORKFLOW.scrubber)}
          min={1}
          max={Math.max(1, total)}
          step={1}
          value={total === 0 ? 1 : shown + 1}
          disabled={total === 0}
          onChange={(position) => {
            const next = position - 1;
            setScrub(next);
            if (timer.current !== null) clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              timer.current = null;
              setScrub(null);
              onPreview(next);
            }, SCRUB_MS);
          }}
          style={{ flex: 1, minWidth: 80 }}
        />
        <button
          type="button"
          data-data-scrub="next"
          title={t(WORKFLOW.nextTitle)}
          // Before the query ran, Next runs it and shows record 1.
          disabled={total === 0 ? !canRun : index >= total - 1}
          onClick={() => onPreview(total === 0 ? 0 : index + 1)}
        >
          {t(WORKFLOW.next)}
        </button>
        <span data-data-record-field="" style={{ display: "inline-flex" }}>
          <NumericField
            value={total === 0 ? null : index + 1}
            min={1}
            max={Math.max(1, total)}
            step={1}
            precision={0}
            disabled={total === 0}
            ariaLabel={t(WORKFLOW.recordNumber)}
            onCommit={(n) => onPreview(Math.round(n) - 1)}
          />
        </span>
      </div>
      {picture ? (
        <figure data-data-preview-picture="" style={{ ...column, margin: 0 }}>
          <img
            src={picture.url}
            alt={t(WORKFLOW.previewAlt, { n: picture.record + 1 })}
            style={{ maxWidth: "100%", border: "1px solid var(--pg-border)" }}
          />
          {picture.overset > 0 ? (
            <figcaption
              data-data-preview-overset=""
              role="status"
              style={muted}
            >
              {t(WORKFLOW.previewOverset, { count: picture.overset })}
            </figcaption>
          ) : null}
        </figure>
      ) : null}
      {onPlace ? (
        <div className="pg-row">
          <button
            type="button"
            data-data-place-record=""
            title={t(WORKFLOW.placeRecordTitle)}
            disabled={total === 0}
            onClick={onPlace}
          >
            {t(WORKFLOW.placeRecord)}
          </button>
        </div>
      ) : null}
      {message ? (
        <span className="pg-panel-note" data-data-step-msg="">
          {message}
        </span>
      ) : null}
    </div>
  );
}

export function OutlierFinder({
  outliers,
  scanning,
  checking,
  onScan,
  onCheckOverflow,
  onPreview,
  current,
  unchecked = false,
}: {
  /** Null: not scanned yet. */
  outliers: readonly Outlier[] | null;
  scanning: boolean;
  checking: boolean;
  /** The overflow check could not try the records (no dry run here). */
  unchecked?: boolean;
  onScan(): void;
  onCheckOverflow(): void;
  onPreview(record: number): void;
  /** The record the preview shows, 0-based. */
  current: number | null;
}) {
  const { t } = useStrings();
  const describe = (o: Outlier): string => {
    switch (o.kind) {
      case "missing":
        if (o.cause)
          return t(MISSING_PICTURE[o.cause.by], {
            field: o.field,
            origin: o.cause.origin,
          });
        return t(WORKFLOW.outlierMissing, { field: o.field });
      case "long":
        return t(WORKFLOW.outlierLong, {
          field: o.field,
          length: o.measure,
          usual: Math.round(o.usual),
        });
      case "ratio":
        return t(WORKFLOW.outlierRatio, {
          field: o.field,
          ratio: ratioText(o.measure),
          usual: ratioText(o.usual),
        });
      case "overflow":
        return t(WORKFLOW.outlierOverflow);
    }
  };
  return (
    <div data-data-outliers="" style={column}>
      <div className="pg-row">
        <strong style={{ fontSize: "var(--dock-text, 14px)" }}>
          {t(WORKFLOW.outliers)}
        </strong>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-data-outliers-scan=""
          disabled={scanning}
          title={t(WORKFLOW.scanTitle)}
          onClick={onScan}
        >
          {scanning ? t(WORKFLOW.scanning) : t(WORKFLOW.scan)}
        </button>
        <button
          type="button"
          data-data-outliers-render=""
          disabled={checking || !outliers || outliers.length === 0}
          title={t(WORKFLOW.renderTitle)}
          onClick={onCheckOverflow}
        >
          {checking ? t(WORKFLOW.rendering) : t(WORKFLOW.render)}
        </button>
      </div>
      {unchecked && (
        <span
          data-data-outliers-unchecked=""
          role="status"
          className="pg-panel-note"
        >
          {t(WORKFLOW.overflowUnchecked)}
        </span>
      )}
      {outliers === null ? (
        <span className="pg-panel-note">{t(WORKFLOW.outliersHint)}</span>
      ) : outliers.length === 0 ? (
        <span
          data-data-outliers-none=""
          role="status"
          className="pg-panel-note"
        >
          {t(WORKFLOW.noOutliers)}
        </span>
      ) : (
        <ul style={list} role="list">
          {outliers.slice(0, 30).map((o) => (
            <li key={`${o.kind}:${o.bindingId}:${o.record}`}>
              <button
                type="button"
                data-data-outlier={o.kind}
                data-record={o.record}
                aria-current={current === o.record ? "true" : undefined}
                onClick={() => onPreview(o.record)}
                style={{
                  ...outlierRow,
                  ...(current === o.record
                    ? { background: "var(--selected-bg, #e6eefc)" }
                    : null),
                }}
              >
                <span style={{ ...badge, ...KIND_LOOK[o.kind] }}>
                  {t(WORKFLOW.recordShort, { n: o.record + 1 })}
                </span>
                <span>{describe(o)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const STEP_LOOK: Record<WorkflowStepState, CSSProperties> = {
  done: { color: "var(--pg-success, #067647)" },
  current: {
    borderColor: "var(--pg-primary, #2b6cb0)",
    color: "var(--pg-primary, #2b6cb0)",
    fontWeight: 600,
  },
  todo: { color: "var(--pg-muted-fg, #5b5b57)" },
  attention: {
    borderColor: "var(--pg-warning, #b54708)",
    color: "var(--pg-warning, #b54708)",
    fontWeight: 600,
  },
};
/** The step a workspace shows. */
const SELECTED: CSSProperties = {
  background: "var(--pg-primary-subtle, #e6eefc)",
  borderColor: "var(--pg-primary, #2b6cb0)",
};
const KIND_LOOK: Record<Outlier["kind"], CSSProperties> = {
  overflow: { background: "#fde2e1", color: "#b42318" },
  missing: { background: "#fef0c7", color: "#b54708" },
  long: { background: "#e6eefc", color: "#2b6cb0" },
  ratio: { background: "#eef2f6", color: "#344054" },
};
const steps: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 2,
  listStyle: "none",
  margin: "0 0 8px",
  padding: 0,
  fontSize: "var(--dock-text, 14px)",
};
const step: CSSProperties = {
  minHeight: 24,
  padding: "0 8px",
  borderRadius: 12,
  border: "1px solid var(--chrome-border, #c9c9c4)",
  background: "var(--pg-bg, #ffffff)",
  font: "inherit",
  cursor: "pointer",
};
const arrow: CSSProperties = {
  padding: "0 2px",
  color: "var(--pg-muted-fg, #5b5b57)",
};
const column: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  margin: "6px 0",
};
const muted: CSSProperties = {
  color: "var(--pg-muted-fg, #5b5b57)",
  fontSize: "var(--dock-text-2, 13px)",
};
const list: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  maxHeight: 220,
  overflowY: "auto",
};
const outlierRow: CSSProperties = {
  display: "flex",
  gap: 6,
  alignItems: "center",
  width: "100%",
  minHeight: 24,
  textAlign: "left",
  border: "none",
  background: "transparent",
  font: "inherit",
  fontSize: "var(--dock-text, 14px)",
  cursor: "pointer",
  padding: "2px 4px",
  borderRadius: 4,
};
const badge: CSSProperties = {
  flexShrink: 0,
  padding: "0 6px",
  borderRadius: 8,
  fontVariantNumeric: "tabular-nums",
};

/** What reading a bound picture found: its width ÷ height (null for a path
 *  it cannot resolve or a picture that does not decode within a few
 *  seconds), or why the picture cannot be had. */
export interface PictureRatio {
  ratio: number | null;
  missing?: MissingPicture;
}

/** The most bytes a picture is read with to measure it. */
const PICTURE_MAX_BYTES = 64 * 1024 * 1024;
const PICTURE_MS = 4000;

/** A picture's width ÷ height, from a URL (http, https, data, blob). The
 *  picture is decoded from local bytes: another origin's is read through
 *  the editor's network wall (`readThroughWall`), and only for an origin
 *  `admits` (the user's consent, as the asset pipeline asks it); one that
 *  is refused or does not answer is a missing picture. */
export async function measureImageRatio(
  src: string,
  options: Pick<WallReadOptions, "admits" | "fetch"> = {},
): Promise<PictureRatio> {
  if (
    !/^(https?:|data:image\/|blob:)/i.test(src.trim()) ||
    typeof Image === "undefined"
  )
    return { ratio: null };
  const read = await readThroughWall(src, {
    ...options,
    maxBytes: PICTURE_MAX_BYTES,
    timeoutMs: PICTURE_MS,
  });
  if (read.kind === "refused")
    return {
      ratio: null,
      missing: {
        by: read.by === "caller" ? "consent" : "wall",
        origin: read.origin,
      },
    };
  if (read.kind === "unreachable")
    return { ratio: null, missing: { by: "unreachable", origin: read.origin } };
  const ratio = await decodedRatio(read.url);
  read.release();
  return { ratio };
}

/** The width ÷ height of the picture at a local URL, or null. */
function decodedRatio(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const done = (r: number | null) => {
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(r);
    };
    const timer = setTimeout(() => done(null), PICTURE_MS);
    img.onload = () =>
      done(
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? img.naturalWidth / img.naturalHeight
          : null,
      );
    img.onerror = () => done(null);
    img.src = src.trim();
  });
}
