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

// Publication health (the brief's 21.06; Check → Overview). It leads with
// what is unresolved: how many issues, the pages they stand on and what
// they would do to the output, then the issues themselves with their
// fixes (editor ADR 1223), each reported by the live layout reads, the PDF
// check, or both under one issue. The output job's PDF check is stated
// with its revision, and a result that no longer holds asks for a recheck
// of the job. The other checks follow, and the document's statistics are
// folded into a summary.
//
// It no longer leads with a "Ready · PDF 1.7" pill: that said the print
// PDF was ready above an overset issue (amends editor ADR 266, 1223).

import {
  CHECK,
  CockpitPanelHeader,
  CockpitSection,
  CockpitBtn,
  Icon,
  useCockpitActions,
  MetricTile,
  StatusPill,
  changedWords,
  findingCounts,
  formatWords,
  pagesWords,
  useCollection,
  useDocumentMeta,
  useDocumentStats,
  usePublicationIssues,
} from "@paged-media/shell";
import type { FontSummary, LinkSummary } from "@paged-media/client";

import { IssuesSection } from "./issues-section";
import { useJobCheck } from "./job-check";
import { defineMessages, useStrings } from "@paged-media/strings";

import { placedLinksValue } from "../../issues/publication-issues";

const M = defineMessages("app.cockpitPublicationHealthPanel", {
  oversetStories: "Overset stories",
  showOversetStories: "Show the overset stories",
  missingLinks: "Missing links",
  showMissingLinks: "Show the missing links",
  lowRes: "Low-res images",
  showLowRes: "Show the low-res images",
  missingFonts: "Missing fonts",
  showMissingFonts: "Show the missing fonts",
  preflightFindings: "Preflight findings",
  showPreflightFindings: "Show the preflight findings",
  title: "Publication health",
  pages: "Pages",
  stories: "Stories",
  frames: "Frames",
  glyphs: "Glyphs",
  placedLinks: "Placed links",
  placedLinksEmbedded: "{count} · {embedded} embedded",
  colorMode: "Color mode",
  notWired: "This risk's data source isn't wired yet",
  unresolved: "Unresolved · All checks",
  noIssues: "No unresolved issues.",
  issuesOnPages:
    "{count, plural, one {# issue affects} other {# issues affect}} {pages}.",
  issuesNoPage:
    "{count, plural, one {# issue affects} other {# issues affect}} the document.",
  pagesOne: "page {page}",
  pagesMany: "{count} pages",
  textLost: "Text would be lost in the PDF.",
  needsAttention: "Needs attention",
  otherChecks: "Other checks",
  statistics:
    "Document statistics · {count, plural, one {# page} other {# pages}}",
  preflight: "Preflight",
  pdfStatus: "{job}: {status}",
  pdfRecheck: "The PDF result needs a recheck of the job.",
});

/** Low-res convention — screen/preflight floor below which a placed
 *  image is flagged. The print floor is 300 ppi; 150 is the editor's
 *  "warn, not fail" threshold the panels share. */
const LOW_RES_PPI = 150;

interface RiskRow {
  key: string;
  label: string;
  /** The tooltip of a row with findings, which opens them. */
  show: string;
  /** The panel that lists this risk's findings, opened by the row. */
  panel: string;
  /** `null` when the data source for this risk isn't available yet
   *  (renders the em-dash seam); a number renders the live count. */
  count: number | null;
}

export function PublicationHealthPanel() {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const stats = useDocumentStats();
  const fonts = useCollection<FontSummary>("fonts");
  const links = useCollection<LinkSummary>("links");
  const { issues } = usePublicationIssues();
  const check = useJobCheck();
  const { view } = check;
  const loaded = meta != null && meta.pageCount > 0;

  const missingFonts = fonts ? fonts.filter((f) => f.isMissing).length : null;
  const missingLinks = links
    ? links.filter((l) => l.status === "missing").length
    : null;
  const lowRes = links
    ? links.filter(
        (l) => l.effectivePpi != null && l.effectivePpi < LOW_RES_PPI,
      ).length
    : null;
  const oversetStories =
    stats && stats.overset_stories != null ? stats.overset_stories : null;
  const { errors, warnings } = findingCounts(view.result?.findings ?? null);
  // Preflight findings only count once a check of the job has run.
  const preflightCount = view.result ? errors + warnings : null;

  // Issues first: how many, on which pages, and what they do to the PDF.
  const unresolved = issues.filter((i) => i.severity !== "info");
  const pages = [
    ...new Set(
      unresolved
        .map((i) => i.pageIndex)
        .filter((p): p is number => p !== undefined && p >= 0),
    ),
  ].sort((a, b) => a - b);
  const pagesText =
    pages.length === 1
      ? strings.t(M.pagesOne, { page: pages[0]! + 1 })
      : strings.t(M.pagesMany, { count: pages.length });
  const summary =
    unresolved.length === 0
      ? strings.t(M.noIssues)
      : pages.length > 0
        ? strings.t(M.issuesOnPages, {
            count: unresolved.length,
            pages: pagesText,
          })
        : strings.t(M.issuesNoPage, { count: unresolved.length });
  const losesText = unresolved.some((i) => i.kind === "overset");
  const pdfChanged = changedWords(strings, view);
  const pdfStatus =
    view.status === "current"
      ? strings.t(CHECK.findings, { count: errors + warnings })
      : view.status === "changed"
        ? strings.t(CHECK.changedSince)
        : view.status === "failed"
          ? strings.t(CHECK.failedShort)
          : strings.t(CHECK.notChecked);

  const riskRows: RiskRow[] = [
    {
      key: "overset",
      label: strings.t(M.oversetStories),
      show: strings.t(M.showOversetStories),
      count: oversetStories,
      panel: "paged.stories",
    },
    {
      key: "missing-links",
      label: strings.t(M.missingLinks),
      show: strings.t(M.showMissingLinks),
      count: missingLinks,
      panel: "paged.links",
    },
    {
      key: "low-res",
      label: strings.t(M.lowRes),
      show: strings.t(M.showLowRes),
      count: lowRes,
      panel: "paged.links",
    },
    {
      key: "fonts",
      label: strings.t(M.missingFonts),
      show: strings.t(M.showMissingFonts),
      count: missingFonts,
      panel: "paged.fonts",
    },
    {
      key: "preflight",
      label: strings.t(M.preflightFindings),
      show: strings.t(M.showPreflightFindings),
      count: preflightCount,
      panel: "paged.preflight",
    },
  ];

  return (
    <div data-publication-health style={{ overflowY: "auto", height: "100%" }}>
      <CockpitPanelHeader title={strings.t(M.title)} />
      {loaded && (
        <CockpitSection title={strings.t(M.unresolved)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span
              data-health-summary={unresolved.length}
              style={{ fontSize: 12.5, fontWeight: 600 }}
            >
              {summary}
              {losesText ? ` ${strings.t(M.textLost)}` : ""}
            </span>
            {unresolved.length > 0 && (
              <span className="pg-label">{strings.t(M.needsAttention)}</span>
            )}
            {/* Editor ADR 1223 — the issues where they are, with their
                fixes, reported by layout, PDF, or both. */}
            <IssuesSection />
            <div
              data-health-pdf={view.status}
              data-health-output={check.spec?.format ?? ""}
              style={{ display: "flex", alignItems: "center", gap: 6 }}
            >
              <span className="pg-ui-xs" style={{ flex: 1 }}>
                {strings.t(M.pdfStatus, {
                  job: check.spec
                    ? [
                        check.spec.name,
                        formatWords(check.spec.format),
                        pagesWords(strings, check.spec.range, meta.pageCount),
                      ]
                        .filter((w): w is string => w !== null)
                        .join(" · ")
                    : strings.t(M.preflight),
                  status: pdfStatus,
                })}
                {view.result
                  ? ` · ${strings.t(CHECK.revision, { revision: view.result.revision })}`
                  : ""}
              </span>
              <StatusPill
                tone={
                  view.status === "current"
                    ? errors > 0
                      ? "error"
                      : warnings > 0
                        ? "warn"
                        : "ok"
                    : view.status === "failed"
                      ? "error"
                      : "warn"
                }
                testId="health-pdf-state"
                title={pdfChanged ?? undefined}
              >
                {pdfStatus}
              </StatusPill>
            </div>
            {view.status === "changed" && (
              <span className="pg-ui-xs" data-health-recheck-note="">
                {strings.t(M.pdfRecheck)}
              </span>
            )}
            <CockpitBtn
              sm
              testId="health-recheck"
              disabled={view.running !== null || !check.spec}
              onClick={() => void check.run()}
            >
              {view.running
                ? strings.t(CHECK.checking)
                : view.result
                  ? strings.t(CHECK.recheck)
                  : strings.t(CHECK.check)}
            </CockpitBtn>
          </div>
        </CockpitSection>
      )}
      <CockpitSection title={strings.t(M.otherChecks)}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {riskRows.map((r) => (
            <RiskRowView key={r.key} row={r} />
          ))}
        </div>
      </CockpitSection>
      <CockpitSection
        title={strings.t(M.statistics, { count: loaded ? meta.pageCount : 0 })}
        defaultOpen={false}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 6,
          }}
        >
          <MetricTile
            label={strings.t(M.pages)}
            value={loaded ? String(meta.pageCount) : "—"}
          />
          <MetricTile
            label={strings.t(M.stories)}
            value={stats ? String(stats.stories) : "—"}
          />
          <MetricTile
            label={strings.t(M.frames)}
            value={stats ? String(stats.frames) : "—"}
          />
          <MetricTile
            label={strings.t(M.glyphs)}
            value={stats ? String(stats.glyphs) : "—"}
          />
          <MetricTile
            label={strings.t(M.placedLinks)}
            value={placedLinksValue(links, (count, embedded) =>
              strings.t(M.placedLinksEmbedded, { count, embedded }),
            )}
          />
          <MetricTile
            label={strings.t(M.colorMode)}
            value={meta?.colorMode ? meta.colorMode.toUpperCase() : "—"}
          />
        </div>
      </CockpitSection>
    </div>
  );
}

function RiskRowView({ row }: { row: RiskRow }) {
  const cockpitActions = useCockpitActions();
  const strings = useStrings();
  const seam = row.count == null;
  const clean = row.count === 0;
  const danger = (row.count ?? 0) > 0;
  const content = (
    <>
      <span
        className="pg-value"
        style={{
          width: 18,
          textAlign: "right",
          flexShrink: 0,
          color: danger ? "var(--status-error)" : undefined,
        }}
      >
        {seam ? "—" : row.count}
      </span>
      <span style={{ flex: 1, fontSize: 12.5 }}>{row.label}</span>
      {clean ? (
        <Icon
          name="ui-check"
          size={13}
          style={{ color: "var(--status-approved)", flexShrink: 0 }}
        />
      ) : danger ? (
        <Icon
          name="ui-chevron-right"
          size={13}
          style={{ color: "var(--pg-muted-fg)", flexShrink: 0 }}
        />
      ) : null}
    </>
  );
  const common = {
    "data-risk-row": row.key,
    "data-risk-count": seam ? undefined : row.count,
    "data-seam": seam ? "" : undefined,
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8,
      padding: "6px 0",
      borderBottom: "1px solid var(--pg-border)",
      opacity: seam ? 0.55 : 1,
    } as const,
  };
  // A row with findings is the way to them (PN-301): a button that opens
  // the panel listing them, as the chevron promises.
  if (danger)
    return (
      <button
        type="button"
        {...common}
        title={row.show}
        onClick={() => cockpitActions.openPanel?.(row.panel)}
        style={{
          ...common.style,
          width: "100%",
          background: "transparent",
          border: "none",
          borderBottom: common.style.borderBottom,
          color: "inherit",
          font: "inherit",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        {content}
      </button>
    );
  return (
    <div {...common} title={seam ? strings.t(M.notWired) : `${row.count}`}>
      {content}
    </div>
  );
}
