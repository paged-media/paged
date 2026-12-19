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

// Layout ▸ Create guides… (Direct Layout DG; the menu row was a "soon"
// seam until now): rows and columns of ruler guides on the current page in
// one step, with gutters, fitted to the margins or to the page. The dialog
// draws the guides it will make on a picture of the page before anything
// is written; Create writes them as ONE batch of `insertGuide` operations,
// so one undo takes them all away. Cancel and Escape write nothing.

import { useState, useSyncExternalStore } from "react";
import type { CSSProperties, ReactNode } from "react";

import type { PageSummary } from "@paged-media/client";
import {
  commandNeeds,
  createValueStore,
  ModalDialog,
  ModalDialogTitle,
  operationFeedbackOf,
  documentScoped,
  scopeOf,
  useCanvasClient,
  useCollection,
  useCurrentPage,
  useEditorScope,
  useEscapeHandler,
  useScoped,
  whenNeeds,
  type CommandContribution,
  type EditorScope,
} from "@paged-media/shell";
import { LengthInput, NumberInput } from "@paged-media/ui";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("app.createGuidesDialog", {
  command: "Create guides…",
  title: "Create guides",
  rows: "Rows",
  columns: "Columns",
  number: "Number",
  gutter: "Gutter",
  fitTo: "Fit guides to",
  margins: "Margins",
  page: "Page",
  preview: "Preview",
  previewCount: "{guides} on page {page}",
  guides: "{count, plural, one {One guide} other {# guides}}",
  noGuides: "No guides: add a row or a column",
  tooNarrow:
    "The gutters leave no room: make them smaller or use fewer rows or columns",
  create: "Create",
  cancel: "Cancel",
  action: "Create guides",
  created: "{count, plural, one {One guide created} other {# guides created}}",
  failed: "The guides were not created",
});

/** Opens the dialog (Layout ▸ Create guides…). */
export const CREATE_GUIDES_COMMAND = "paged.layout.createGuides";

const OPEN = documentScoped("createGuidesDialog", () =>
  createValueStore(false),
);

/** Show `scope`'s Create guides dialog. */
export function openCreateGuides(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

export function buildCreateGuidesCommands(): CommandContribution[] {
  return [
    {
      id: CREATE_GUIDES_COMMAND,
      get title() {
        return t(M.command);
      },
      category: "Layout",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: (paged) => openCreateGuides(scopeOf(paged)),
    },
  ];
}

/** What the dialog asks for. */
export interface GuideGrid {
  rows: number;
  rowGutter: number;
  columns: number;
  columnGutter: number;
  fit: "margins" | "page";
}

export const GUIDE_GRID_DEFAULTS: GuideGrid = {
  rows: 1,
  rowGutter: 12,
  columns: 2,
  columnGutter: 12,
  fit: "margins",
};

/** One guide to make: page-local, on the axis across its orientation. */
export interface PlannedGuide {
  orientation: "horizontal" | "vertical";
  position: number;
}

/** The page's area the grid divides. */
function areaOf(page: PageSummary, fit: GuideGrid["fit"]) {
  const [w, h] = page.sizePt;
  if (fit === "page") return { x0: 0, x1: w, y0: 0, y1: h };
  return {
    x0: page.marginLeftPt ?? 0,
    x1: w - (page.marginRightPt ?? 0),
    y0: page.marginTopPt ?? 0,
    y1: h - (page.marginBottomPt ?? 0),
  };
}

/** The edges between `count` cells of [start, end] split by `gutter`:
 *  both edges of every gutter (one, where the gutter is zero). Null when
 *  the gutters leave the cells no room. */
function edges(
  start: number,
  end: number,
  count: number,
  gutter: number,
): number[] | null {
  const n = Math.max(1, Math.floor(count));
  const g = Math.max(0, gutter);
  const cell = (end - start - (n - 1) * g) / n;
  if (!(cell > 0)) return null;
  const out: number[] = [];
  for (let i = 1; i < n; i++) {
    const before = start + i * cell + (i - 1) * g;
    out.push(before);
    if (g > 0) out.push(before + g);
  }
  return out;
}

/**
 * The guides a grid makes on `page`: the edges between its rows
 * (horizontal guides) and its columns (vertical guides), page-local and
 * rounded to a hundredth of a point. Null when the gutters leave no room.
 */
export function planGuides(
  page: PageSummary,
  grid: GuideGrid,
): PlannedGuide[] | null {
  const a = areaOf(page, grid.fit);
  const ys = edges(a.y0, a.y1, grid.rows, grid.rowGutter);
  const xs = edges(a.x0, a.x1, grid.columns, grid.columnGutter);
  if (!ys || !xs) return null;
  const round = (v: number) => Math.round(v * 100) / 100;
  return [
    ...ys.map((y) => ({
      orientation: "horizontal" as const,
      position: round(y),
    })),
    ...xs.map((x) => ({
      orientation: "vertical" as const,
      position: round(x),
    })),
  ];
}

export function CreateGuidesDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? <CreateGuides onClose={() => store.set(false)} /> : null;
}

function CreateGuides({ onClose }: { onClose: () => void }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const pages = useCollection<PageSummary>("pages");
  const current = useCurrentPage();
  // The page the dialog opened on: the view may move behind it.
  const [pageId] = useState(current.pageId);
  const [grid, setGrid] = useState<GuideGrid>(GUIDE_GRID_DEFAULTS);
  const [busy, setBusy] = useState(false);
  const page = pages?.find((p) => p.selfId === pageId) ?? pages?.[0] ?? null;
  const plan = page ? planGuides(page, grid) : null;
  const set = <K extends keyof GuideGrid>(key: K, value: GuideGrid[K]) =>
    setGrid((g) => ({ ...g, [key]: value }));

  useEscapeHandler({
    id: "paged.createGuidesDialog",
    tier: "modal",
    isActive: () => true,
    resolve: () => onClose(),
  });

  const create = async () => {
    if (!page || !plan || plan.length === 0 || busy) return;
    setBusy(true);
    const ops = plan.map((g) => ({
      op: "insertGuide",
      args: {
        spreadId: page.spreadId,
        pageIndex: page.indexInSpread ?? 0,
        orientation: g.orientation,
        position: g.position,
      },
    }));
    const reply = await client
      .mutate({ op: "batch", args: { ops } } as never)
      .catch(() => null);
    setBusy(false);
    const ok = reply?.kind === "mutationApplied";
    operationFeedbackOf(scope).report({
      action: strings.t(M.action),
      outcome: ok ? "success" : "recoverable-failure",
      ...(ok
        ? { title: strings.t(M.created, { count: plan.length }) }
        : { reason: strings.t(M.failed) }),
      source: "paged.layout.createGuides",
    });
    if (ok) onClose();
  };

  return (
    <ModalDialog
      onClose={onClose}
      data-create-guides-dialog=""
      style={dialogStyle}
    >
      <ModalDialogTitle
        id="create-guides-title"
        style={{ margin: "0 0 12px", fontSize: 14, fontWeight: 600 }}
      >
        {strings.t(M.title)}
      </ModalDialogTitle>
      <div style={{ display: "flex", gap: 16 }}>
        <div style={{ display: "grid", gap: 10, flex: 1 }}>
          <Section title={strings.t(M.rows)}>
            <Row label={strings.t(M.number)}>
              <NumberInput
                aria-label={`${strings.t(M.rows)} ${strings.t(M.number)}`}
                value={grid.rows}
                min={1}
                max={100}
                precision={0}
                onChange={(v) => set("rows", Math.max(1, Math.round(v)))}
              />
            </Row>
            <Row label={strings.t(M.gutter)}>
              <LengthInput
                aria-label={`${strings.t(M.rows)} ${strings.t(M.gutter)}`}
                valuePt={grid.rowGutter}
                onChangePt={(v) => set("rowGutter", Math.max(0, v))}
              />
            </Row>
          </Section>
          <Section title={strings.t(M.columns)}>
            <Row label={strings.t(M.number)}>
              <NumberInput
                aria-label={`${strings.t(M.columns)} ${strings.t(M.number)}`}
                value={grid.columns}
                min={1}
                max={100}
                precision={0}
                onChange={(v) => set("columns", Math.max(1, Math.round(v)))}
              />
            </Row>
            <Row label={strings.t(M.gutter)}>
              <LengthInput
                aria-label={`${strings.t(M.columns)} ${strings.t(M.gutter)}`}
                valuePt={grid.columnGutter}
                onChangePt={(v) => set("columnGutter", Math.max(0, v))}
              />
            </Row>
          </Section>
          <Section title={strings.t(M.fitTo)}>
            <div role="radiogroup" style={{ display: "flex", gap: 12 }}>
              {(["margins", "page"] as const).map((fit) => (
                <label key={fit} style={{ display: "flex", gap: 6 }}>
                  <input
                    type="radio"
                    name="create-guides-fit"
                    data-create-guides-fit={fit}
                    checked={grid.fit === fit}
                    onChange={() => set("fit", fit)}
                  />
                  {strings.t(fit === "margins" ? M.margins : M.page)}
                </label>
              ))}
            </div>
          </Section>
        </div>
        <figure style={{ margin: 0, width: 150 }}>
          <figcaption style={captionStyle}>{strings.t(M.preview)}</figcaption>
          {page && <Preview page={page} plan={plan ?? []} />}
        </figure>
      </div>
      <p
        data-create-guides-summary={plan === null ? "invalid" : plan.length}
        role="status"
        style={{ margin: "12px 0 0", fontSize: 12, color: color.mutedFg }}
      >
        {plan === null
          ? strings.t(M.tooNarrow)
          : plan.length === 0
            ? strings.t(M.noGuides)
            : strings.t(M.previewCount, {
                guides: strings.t(M.guides, { count: plan.length }),
                page: String(page?.index ?? 1),
              })}
      </p>
      <div style={footerStyle}>
        <button
          type="button"
          data-create-guides-cancel=""
          onClick={onClose}
          style={buttonStyle(false)}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-create-guides-create=""
          disabled={busy || !plan || plan.length === 0}
          onClick={() => void create()}
          style={buttonStyle(true)}
        >
          {strings.t(M.create)}
        </button>
      </div>
    </ModalDialog>
  );
}

/** The page, its margins and the planned guides, drawn small. */
function Preview({ page, plan }: { page: PageSummary; plan: PlannedGuide[] }) {
  const [w, h] = page.sizePt;
  const m = areaOf(page, "margins");
  return (
    <svg
      data-create-guides-preview={plan.length}
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: "100%", background: "#fff", borderRadius: 2 }}
      role="img"
      aria-hidden="true"
    >
      <rect
        x={m.x0}
        y={m.y0}
        width={Math.max(0, m.x1 - m.x0)}
        height={Math.max(0, m.y1 - m.y0)}
        fill="none"
        stroke="#d946ef"
        strokeWidth={w / 150}
      />
      {plan.map((g, i) =>
        g.orientation === "vertical" ? (
          <line
            key={i}
            x1={g.position}
            x2={g.position}
            y1={0}
            y2={h}
            stroke="#06b6d4"
            strokeWidth={w / 150}
          />
        ) : (
          <line
            key={i}
            x1={0}
            x2={w}
            y1={g.position}
            y2={g.position}
            stroke="#06b6d4"
            strokeWidth={w / 150}
          />
        ),
      )}
    </svg>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset style={{ border: "none", margin: 0, padding: 0 }}>
      <legend style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>
        {title}
      </legend>
      <div style={{ display: "grid", gap: 6 }}>{children}</div>
    </fieldset>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ width: 64, fontSize: 12, color: color.mutedFg }}>
        {label}
      </span>
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(440px, 92vw)",
  padding: 18,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
};

const captionStyle: CSSProperties = {
  fontSize: 12,
  color: color.mutedFg,
  marginBottom: 4,
};

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
  marginTop: 14,
};

function buttonStyle(primary: boolean): CSSProperties {
  return {
    padding: "6px 14px",
    borderRadius: 7,
    fontSize: 13,
    border: `1px solid ${color.border}`,
    background: primary ? color.primary : "transparent",
    color: primary ? color.primaryFg : color.fg,
  };
}
