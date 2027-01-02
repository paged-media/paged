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

// The Export workspace's bar (Direct Layout 09.73, 09.74): the format, the
// job it would write, and the next step. For a PDF that is the output job
// with its check, and the action names what to do next (Review issue while
// a finding stands, else Export PDF…); for page images, the files the
// batch would write, their pixel size and whether their names are unique,
// before the batch is enabled. Changing the format writes nothing and
// keeps the PDF job as it is.

import {
  CHECK,
  documentTitleOf,
  findingCounts,
  formatWords,
  locatorWords,
  nextIssueIndex,
  notifyExportPdfDialog,
  pagesWords,
  useCanvasClient,
  useCockpitActions,
  useCollection,
  useDocument,
  useDocumentMeta,
  useEditorScope,
} from "@paged-media/shell";
import { modeContext } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";
import { artboardNameOf } from "@paged-media/helpers";
import type { PageSummaryLike } from "@paged-media/tools";
import { useState } from "react";

import {
  imageExportPlan,
  reportImageExport,
  runImageExport,
  setSelectedExportTarget,
  useImageSettings,
  useSelectedExportTarget,
} from "../../panels/output/export-targets";
import { useJobCheck } from "../../panels/output/job-check";
import { useObjectNames } from "../../panels/output/object-names";
import { BarButton, BarReadout } from "../contexts/kit";
import { barContribution, type BarContribution } from "../contexts/types";
import { OUTPUT_BAR as M } from "./output-messages";

const EXPORT = modeContext("export");
const PREFLIGHT_PANEL = "paged.preflight";

function Format() {
  const scope = useEditorScope();
  const strings = useStrings();
  const { handle } = useDocument();
  const images = useSelectedExportTarget() === "image";
  return (
    <span className="pg-bar-segments">
      <BarButton
        testId="export-format-pdf"
        title={strings.t(M.pdfTitle)}
        pressed={!images}
        onClick={() => setSelectedExportTarget(scope, "pdf-x4")}
      >
        {strings.t(M.pdf)}
      </BarButton>
      <BarButton
        testId="export-format-images"
        title={strings.t(M.pageImagesTitle)}
        pressed={images}
        disabled={!handle}
        onClick={() => setSelectedExportTarget(scope, "image")}
      >
        {strings.t(M.pageImages)}
      </BarButton>
    </span>
  );
}

/** The PDF job: preset, standard, pages, profile, and its check. */
function PdfJob() {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const { spec, view, blockers } = useJobCheck();
  if (!spec || !meta) return <BarReadout testId="export-job">—</BarReadout>;
  const { errors, warnings } = findingCounts(view.result?.findings ?? null);
  const status =
    view.status === "current"
      ? strings.t(CHECK.findings, { count: errors + warnings })
      : view.status === "changed"
        ? strings.t(CHECK.changedSince)
        : strings.t(
            view.status === "failed" ? CHECK.failedShort : CHECK.notChecked,
          );
  return (
    <span
      data-export-pdf-job=""
      data-check-status={view.status}
      data-job-blocked={blockers.length > 0 ? "" : undefined}
    >
      <BarReadout testId="export-job" title={blockers[0]?.text}>
        {spec.name ? `${spec.name} · ` : ""}
        {formatWords(spec)}
        {" · "}
        {pagesWords(strings, spec.range, meta.pageCount)}
        {" · "}
        {spec.profile ?? strings.t(CHECK.noProfile)}
        {" · "}
        {blockers.length > 0 ? strings.t(M.exportBlocked) : status}
      </BarReadout>
    </span>
  );
}

/** The next step of the PDF job (09.73): its first finding while one
 *  stands, else the export, which opens the dialog. */
function PdfActions() {
  const scope = useEditorScope();
  const strings = useStrings();
  const meta = useDocumentMeta();
  const actions = useCockpitActions();
  const { view } = useJobCheck();
  const findings = view.result?.findings ?? [];
  const { errors, warnings } = findingCounts(view.result?.findings ?? null);
  const issues = errors + warnings;
  // Named as Preflight names it, so it is the error the Check bar's count
  // opens (09.71).
  const at = nextIssueIndex(findings, -1);
  const first = at !== null ? (findings[at] ?? null) : null;
  const names = useObjectNames(first?.item ? [first.item] : []);
  const review = view.status === "current" && issues > 0;
  const reviewButton = (
    <BarButton
      key="review"
      testId="export-review-issue"
      primary={review}
      title={
        view.result === null
          ? strings.t(M.checkFirst)
          : first
            ? strings.t(M.reviewFinding, {
                finding: first.message,
                where: locatorWords(strings, first, names) ?? "",
              })
            : strings.t(M.reviewIssueTitle)
      }
      disabled={!actions.openPanel || issues === 0}
      onClick={() => actions.openPanel?.(PREFLIGHT_PANEL)}
    >
      {strings.t(M.reviewIssue)}
    </BarButton>
  );
  const exportButton = (
    <BarButton
      key="export"
      testId="export-pdf"
      primary={!review}
      title={strings.t(M.exportPdfTitle)}
      disabled={!meta}
      onClick={() => notifyExportPdfDialog(scope, "open")}
    >
      {strings.t(M.exportPdf)}
    </BarButton>
  );
  return (
    <span data-export-next={review ? "review-issue" : "export-pdf"} style={row}>
      {review ? [reviewButton, exportButton] : [exportButton, reviewButton]}
    </span>
  );
}

const row = { display: "inline-flex", alignItems: "center", gap: 6 } as const;

/** The files the image batch would write, from the Export inspector's
 *  settings; the plan and the run are the Export Center's. */
function useImageBatch() {
  const meta = useDocumentMeta();
  const { handle, sourceName } = useDocument();
  const settings = useImageSettings();
  const pages = useCollection<PageSummaryLike>("pages");
  if (!handle) return null;
  const batch = {
    pageIds: handle.pageIds,
    pageSizesPt: handle.pageSizesPt,
    settings,
    activePageIndex: Math.max(
      0,
      meta?.activePage ? handle.pageIds.indexOf(meta.activePage) : 0,
    ),
    baseName: documentTitleOf(meta?.documentName, sourceName),
  };
  const pageNames = pages
    ? handle.pageIds.map((id) => {
        const page = pages.find((p) => p.selfId === id);
        return page ? artboardNameOf(page) : null;
      })
    : null;
  return { batch, pageNames, plan: imageExportPlan({ ...batch, pageNames }) };
}

function ImagePlan() {
  const strings = useStrings();
  const images = useImageBatch();
  if (!images) return <BarReadout testId="export-job">—</BarReadout>;
  const { plan } = images;
  const first = plan.files[0];
  const sizes = new Set(plan.files.map((f) => `${f.widthPx}x${f.heightPx}`));
  const collide = plan.refused === "names";
  return (
    <span style={row}>
      <span data-export-image-bar-plan="">
        <BarReadout testId="export-images-plan">
          {plan.refused === "range"
            ? strings.t(M.rangeNone)
            : first
              ? strings.t(sizes.size > 1 ? M.imagePlanMixed : M.imagePlan, {
                  count: plan.files.length,
                  sizes: sizes.size,
                  w: first.widthPx,
                  h: first.heightPx,
                })
              : "—"}
        </BarReadout>
      </span>
      {first ? (
        <span
          data-export-image-bar-names={collide ? "collide" : "unique"}
          style={collide ? { color: "var(--status-error)" } : undefined}
        >
          <BarReadout testId="export-images-names">
            {collide
              ? strings.t(M.namesCollide, { name: plan.collisions[0]! })
              : strings.t(M.namesUnique)}
          </BarReadout>
        </span>
      ) : null}
    </span>
  );
}

/** Export the planned files; refused while two would share a name. */
function ImageAction() {
  const scope = useEditorScope();
  const strings = useStrings();
  const client = useCanvasClient();
  const images = useImageBatch();
  const [running, setRunning] = useState(false);
  const count = images?.plan.files.length ?? 0;
  const run = async () => {
    if (!images) return;
    const { batch, pageNames } = images;
    setRunning(true);
    const result = await runImageExport(client, {
      ...batch,
      pageNames: pageNames ?? undefined,
    }).catch((err: unknown) => ({
      error: err instanceof Error ? err.message : String(err),
    }));
    reportImageExport(scope, batch.settings, result, batch.pageIds.length);
    setRunning(false);
  };
  return (
    <span data-export-next="export-images">
      <BarButton
        testId="export-images"
        primary
        title={strings.t(M.exportImagesTitle)}
        disabled={running || count === 0 || images?.plan.refused !== undefined}
        onClick={() => void run()}
      >
        {strings.t(M.exportImages, { count })}
      </BarButton>
    </span>
  );
}

function Output() {
  return useSelectedExportTarget() === "image" ? <ImagePlan /> : <PdfJob />;
}

function Action() {
  return useSelectedExportTarget() === "image" ? (
    <ImageAction />
  ) : (
    <PdfActions />
  );
}

export function exportModeContribution(): BarContribution {
  const { g, c } = barContribution();
  const at = [EXPORT];
  return {
    groups: [
      g("export.format", t(M.format), at, 10, { priority: 70 }),
      g("export.job", t(M.job), at, 20, {
        priority: 90,
        detail: { panel: "paged.export-inspector" },
      }),
      g("export.action", t(M.action), at, 30, {
        priority: 100,
        collapse: "never",
      }),
    ],
    controls: [
      c("export.format", "export.format", t(M.format), at, {
        render: Format,
        minWidth: 140,
      }),
      c("export.job", "export.job", t(M.output), at, {
        render: Output,
        minWidth: 240,
      }),
      c("export.action", "export.action", t(M.action), at, {
        render: Action,
        minWidth: 110,
      }),
    ],
  };
}
