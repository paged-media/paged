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

// Preflight (the brief's 21.09; Check → Findings): the output job's PDF
// check. "Check" runs the REAL pipeline — an export of the job, its own
// standard and profile and pages, bytes discarded — and the result lands in
// the check-result store with the job and the revision it describes.
//
// The header keeps what the result is about at the top: the job, its
// standard and profile, the pages checked, the run time and the revision.
// A document edit retires a passing result at once ("Changed since
// check", with the revision it moved to); a change of the job's standard,
// profile or pages does too. Older findings stay, dated and marked as
// previous; a late result for an earlier revision or another job is
// ignored by the store. Recheck and Next issue are within reach; a finding
// names its object and page ("Final frame, p 7"), never a raw id, with the
// engine's code kept in its details.

import { useState } from "react";
import {
  CHECK,
  CockpitPanelHeader,
  CockpitSection,
  CockpitBtn,
  StatusPill,
  agoWords,
  changedWords,
  clockWords,
  formatWords,
  jobWords,
  nextIssueIndex,
  pagesWords,
  useCollectionRead,
  useDocumentMeta,
  useCheckClock,
  type CheckView,
} from "@paged-media/shell";
import { LOW_PPI } from "@paged-media/helpers";
import type { LinkSummary } from "@paged-media/client";

import { LoadFailed } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { linkedFileOf } from "../../ui/object-tree-model";
import { FindingGroup, GroupKicker } from "./finding-group";
import { useJobCheck, useRevealFinding } from "./job-check";
import { useObjectNames } from "./object-names";
import { PrintCheck } from "./print-check";

const M = defineMessages("app.cockpitPreflightPanel", {
  title: "Preflight",
  embeddedPicture: "Embedded picture",
  placedTimes: "{count} placed",
  outputCheck: "Output check",
  validateHint:
    "Exports the job's PDF through the real pipeline and reports its " +
    "findings: the same checks the export performs.",
  errors: "Errors",
  warnings: "Warnings",
  links: "Links",
  noLinks: "No placed links.",
  linksFailed: "The placed links could not be read.",
  imagesNotChecked: "Not checked: the placed links could not be read.",
  openToInspectLinks: "Open a document to inspect links.",
  images: "Image resolution",
  openToCheckImages: "Open a document to check its images.",
  noResolution: "No placed image reports its resolution.",
  allAbove: "Every placed image is at {ppi} ppi or more.",
  someBelow: "{low} of {total} placed images below {ppi} ppi.",
});

/** The status pill of a view: what the shown result says, or why it does
 *  not hold. */
function statusPill(
  strings: ReturnType<typeof useStrings>,
  view: CheckView,
): { tone: "ok" | "warn" | "error" | "info"; text: string } | null {
  if (view.status === "failed")
    return { tone: "error", text: strings.t(CHECK.failedShort) };
  if (view.status === "changed")
    return { tone: "warn", text: strings.t(CHECK.changedSince) };
  if (view.status === "unchecked")
    return view.running
      ? { tone: "info", text: strings.t(CHECK.checking) }
      : null;
  const findings = view.result?.findings ?? [];
  const count = findings.length || (view.result?.diagnostics.length ?? 0);
  return {
    tone:
      count === 0
        ? "ok"
        : findings.some((f) => f.severity === "error")
          ? "error"
          : "warn",
    text: strings.t(CHECK.findings, { count }),
  };
}

export function PreflightPanel() {
  const strings = useStrings();
  const reveal = useRevealFinding();
  const meta = useDocumentMeta();
  // A failed read is no "No placed links", and no image passes on it.
  const linksRead = useCollectionRead<LinkSummary>("links");
  const links = linksRead.error !== null ? null : linksRead.items;
  const check = useJobCheck();
  const { view, spec, blockers } = check;
  const [cursor, setCursor] = useState(-1);
  const loaded = meta != null && meta.pageCount > 0;
  const result = view.result;
  const now = useCheckClock(result?.at);
  const findings = result?.findings ?? [];
  const names = useObjectNames(findings.map((f) => f.item));
  const running = view.running !== null;
  const current = view.status === "current";
  const pill = statusPill(strings, view);
  const changed = changedWords(strings, view);
  const job = view.job ?? spec;

  // A finding opens its object (selected, the view fitted to it), else its
  // page.
  const openFinding = (index: number) => {
    const f = findings[index];
    if (!f) return;
    setCursor(index);
    reveal(f);
  };
  const next = nextIssueIndex(findings, cursor);

  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity !== "error");

  return (
    <div data-preflight-panel style={{ overflowY: "auto", height: "100%" }}>
      <CockpitPanelHeader title={strings.t(M.title)} />

      <CockpitSection
        title={strings.t(M.outputCheck)}
        right={
          pill ? (
            <StatusPill tone={pill.tone} testId="validation-state">
              {pill.text}
            </StatusPill>
          ) : undefined
        }
      >
        <div
          data-check-header=""
          data-check-status={view.status}
          data-check-running={running ? "" : undefined}
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          {job && (
            <span className="pg-ui-xs" data-check-job={job.format}>
              {strings.t(CHECK.job, { job: jobWords(job) })}
              {" · "}
              {formatWords(job)}
              {" · "}
              {job.profile ?? strings.t(CHECK.noProfile)}
            </span>
          )}
          {job && (
            <span className="pg-ui-xs pg-value" data-check-pages="">
              {strings.t(CHECK.pagesChecked, {
                pages: pagesWords(strings, job.range, meta?.pageCount),
              })}
            </span>
          )}
          {result && (
            <span
              className="pg-ui-xs pg-value"
              data-preflight-checked={result.revision}
              data-preflight-stale={current ? undefined : ""}
              title={agoWords(strings, result.at, now)}
            >
              {strings.t(CHECK.lastRun, {
                time: clockWords(result.at),
                revision: result.revision,
              })}
            </span>
          )}
          {changed && (
            <span
              className="pg-ui-xs"
              data-check-changed={view.changedBy ?? ""}
              style={{ color: "var(--pg-warning-fg)" }}
            >
              {changed}
            </span>
          )}
          {view.failure && (
            <span
              className="pg-ui-xs"
              data-check-failure=""
              style={{ color: "var(--status-error)" }}
            >
              {strings.t(CHECK.failed, { reason: view.failure.reason })}
            </span>
          )}
          {blockers.map((b) => (
            <span
              key={b.id}
              className="pg-ui-xs"
              data-check-blocker={b.id}
              style={{ color: "var(--status-error)" }}
            >
              {b.text}
            </span>
          ))}
          <div className="flex flex-wrap gap-2">
            <CockpitBtn
              primary
              disabled={!loaded || running || !spec}
              testId="run-validation"
              onClick={() => void check.run()}
            >
              {running
                ? strings.t(CHECK.checking)
                : view.status === "failed"
                  ? strings.t(CHECK.retry)
                  : result
                    ? strings.t(CHECK.recheck)
                    : strings.t(CHECK.check)}
            </CockpitBtn>
            <CockpitBtn
              disabled={next === null}
              testId="next-issue"
              onClick={() => next !== null && openFinding(next)}
            >
              {strings.t(CHECK.nextIssue)}
            </CockpitBtn>
          </div>
          <span className="pg-ui-xs">{strings.t(M.validateHint)}</span>
          {view.partial && (
            <span className="pg-ui-xs" data-preflight-partial="">
              {strings.t(CHECK.partial, {
                pages: pagesWords(strings, view.partial.job.range),
                count:
                  view.partial.findings.length ||
                  view.partial.diagnostics.length,
              })}
            </span>
          )}
          {/* The rest of the job is not implied to pass: the check of every
              page is one press away (Direct Layout ch32, Partial result). */}
          {view.partial && (
            <div>
              <CockpitBtn
                disabled={!loaded || running || !spec}
                testId="check-whole-job"
                onClick={() => void check.run()}
              >
                {strings.t(CHECK.checkWholeJob)}
              </CockpitBtn>
            </div>
          )}

          {result && !current && findings.length > 0 && (
            <span className="pg-panel-heading" data-preflight-previous="">
              {strings.t(CHECK.previousFindings)}
            </span>
          )}
          {errors.length > 0 && (
            <FindingGroup
              groupKey="errors"
              label={strings.t(M.errors)}
              tone="var(--status-error)"
              findings={errors}
              all={findings}
              names={names}
              cursor={cursor}
              onOpen={openFinding}
              source={strings.t(CHECK.sourcePdf)}
            />
          )}
          {warnings.length > 0 && (
            <FindingGroup
              groupKey="warnings"
              label={strings.t(M.warnings)}
              tone="var(--status-review)"
              findings={warnings}
              all={findings}
              names={names}
              cursor={cursor}
              onOpen={openFinding}
              source={strings.t(CHECK.sourcePdf)}
            />
          )}

          {/* An older engine with no structured findings: its flat
              messages, under one Warnings group. */}
          {result && findings.length === 0 && result.diagnostics.length > 0 && (
            <>
              <GroupKicker
                groupKey="warnings"
                label={strings.t(M.warnings)}
                count={result.diagnostics.length}
                tone="var(--status-review)"
              />
              {result.diagnostics.map((d, i) => (
                <div
                  key={i}
                  data-preflight-finding
                  className="pg-ui-xs"
                  style={{
                    border: "1px solid var(--pg-border)",
                    borderLeft: "3px solid var(--status-review)",
                    borderRadius: "var(--radius-sm)",
                    padding: "6px 8px",
                    lineHeight: 1.35,
                  }}
                >
                  {d}
                </div>
              ))}
            </>
          )}

          {/* The engine's own messages and codes, kept for the record. */}
          {result && findings.length > 0 && result.diagnostics.length > 0 && (
            <details data-preflight-details="" className="pg-ui-xs">
              <summary>
                {strings.t(CHECK.technicalDetails, {
                  count: result.diagnostics.length,
                })}
              </summary>
              {result.diagnostics.map((d, i) => (
                <div key={i} className="pg-mono-meta">
                  {d}
                </div>
              ))}
            </details>
          )}

          {current &&
            findings.length === 0 &&
            result?.diagnostics.length === 0 && (
              <span className="pg-ui-xs" data-preflight-clean>
                {strings.t(CHECK.clean)}
              </span>
            )}
        </div>
      </CockpitSection>

      <CockpitSection
        title={strings.t(M.links)}
        right={
          <span className="pg-mono-meta">{links ? links.length : "—"}</span>
        }
      >
        {linksRead.error !== null ? (
          <LoadFailed
            message={strings.t(M.linksFailed)}
            detail={linksRead.error}
            onRetry={linksRead.retry}
            busy={linksRead.loading}
            attr="data-preflight-links-failed"
          />
        ) : links && links.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {linkRows(links).map((r) => (
              <div
                key={r.key}
                data-preflight-link={r.count}
                className="pg-ui-xs flex min-w-0 items-baseline gap-2"
              >
                <span className="min-w-0 flex-1 truncate">
                  {r.name ?? strings.t(M.embeddedPicture)}
                </span>
                {r.count > 1 && (
                  <span className="shrink-0">
                    {strings.t(M.placedTimes, { count: r.count })}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <span className="pg-ui-xs">
            {loaded ? strings.t(M.noLinks) : strings.t(M.openToInspectLinks)}
          </span>
        )}
      </CockpitSection>

      <PrintCheck loaded={loaded} />

      <CockpitSection title={strings.t(M.images)} defaultOpen={false}>
        <ImagesCheck
          links={links}
          loaded={loaded}
          failed={linksRead.error !== null}
        />
      </CockpitSection>
    </div>
  );
}

/** The links by their file: a file placed twice, or the pictures without a
 *  file, make one row with a count. */
function linkRows(
  links: readonly LinkSummary[],
): Array<{ key: string; name: string | null; count: number }> {
  const rows = new Map<
    string,
    { key: string; name: string | null; count: number }
  >();
  for (const l of links) {
    const name = linkedFileOf(l.uri);
    const key = name === null ? "" : l.uri;
    const row = rows.get(key);
    if (row) row.count++;
    else rows.set(key, { key, name, count: 1 });
  }
  return [...rows.values()];
}

/** The effective-PPI check, from the links collection, which carries each
 *  placement's effective resolution (PN-302: the seam that said the check
 *  waited for engine accessors outlived its gap). */
function ImagesCheck({
  links,
  loaded,
  failed,
}: {
  links: readonly LinkSummary[] | null;
  loaded: boolean;
  /** The links could not be read: nothing is said to pass. */
  failed: boolean;
}) {
  const strings = useStrings();
  if (failed && loaded)
    return (
      <span className="pg-ui-xs" data-preflight-images-unchecked="">
        {strings.t(M.imagesNotChecked)}
      </span>
    );
  if (!links || !loaded)
    return <span className="pg-ui-xs">{strings.t(M.openToCheckImages)}</span>;
  const measured = links.filter((l) => l.effectivePpi != null);
  const low = measured.filter((l) => l.belowPpi != null);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="pg-ui-xs" data-preflight-ppi={low.length}>
        {measured.length === 0
          ? strings.t(M.noResolution)
          : low.length === 0
            ? strings.t(M.allAbove, { ppi: LOW_PPI })
            : strings.t(M.someBelow, {
                low: low.length,
                total: measured.length,
                ppi: LOW_PPI,
              })}
      </span>
      {low.map((l, i) => (
        <span
          key={`${l.hostSelfId}-${i}`}
          className="pg-ui-xs"
          data-preflight-low-res
        >
          {linkedFileOf(l.uri) ?? strings.t(M.embeddedPicture)} ·{" "}
          {Math.round(l.effectivePpi ?? 0)} ppi
        </span>
      ))}
    </div>
  );
}
