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
  locatorWords,
  nextIssueIndex,
  pagesWords,
  useCollectionRead,
  useDocumentMeta,
  useCheckClock,
  type CheckFinding,
  type CheckView,
} from "@paged-media/shell";
import type { LinkSummary } from "@paged-media/client";

import { LoadFailed } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useJobCheck, useRevealFinding } from "./job-check";
import { useObjectNames } from "./object-names";

const M = defineMessages("app.cockpitPreflightPanel", {
  title: "Preflight",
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
  imagesBleed: "Images & bleed",
  openToCheckImages: "Open a document to check its images.",
  noResolution: "No placed image reports its resolution.",
  allAbove: "Every placed image is at {ppi} ppi or more.",
  someBelow: "{low} of {total} placed images below {ppi} ppi.",
  bleedNotChecked: "Bleed coverage is not checked yet.",
  openFinding: "Open {where}",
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
              {formatWords(job.format)}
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
          <div style={{ display: "flex", gap: 6 }}>
            <CockpitBtn
              sm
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
              sm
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
                sm
                disabled={!loaded || running || !spec}
                testId="check-whole-job"
                onClick={() => void check.run()}
              >
                {strings.t(CHECK.checkWholeJob)}
              </CockpitBtn>
            </div>
          )}

          {result && !current && findings.length > 0 && (
            <span className="pg-label" data-preflight-previous="">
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
            {links.map((l, i) => (
              <div
                key={`${l.hostSelfId}-${i}`}
                data-preflight-link
                className="pg-ui-xs"
                style={{
                  display: "flex",
                  gap: 6,
                  alignItems: "baseline",
                  minWidth: 0,
                }}
              >
                <span className="pg-mono-meta" style={{ flexShrink: 0 }}>
                  {l.hostKind}
                </span>
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {l.uri.split("/").pop() ?? l.uri}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <span className="pg-ui-xs">
            {loaded ? strings.t(M.noLinks) : strings.t(M.openToInspectLinks)}
          </span>
        )}
      </CockpitSection>

      <CockpitSection title={strings.t(M.imagesBleed)} defaultOpen={false}>
        <ImagesCheck
          links={links}
          loaded={loaded}
          failed={linksRead.error !== null}
        />
      </CockpitSection>
    </div>
  );
}

/** Below this effective resolution a placed image reads as low
 *  resolution: the 150-ppi convention Health and Output readiness count
 *  by. */
const LOW_RES_PPI = 150;

/** The effective-PPI check, from the links collection, which carries each
 *  placement's effective resolution (PN-302: the seam that said the check
 *  waited for engine accessors outlived its gap). Bleed coverage is not
 *  checked yet, and the section says so. */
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
  const low = measured.filter((l) => (l.effectivePpi ?? 0) < LOW_RES_PPI);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="pg-ui-xs" data-preflight-ppi={low.length}>
        {measured.length === 0
          ? strings.t(M.noResolution)
          : low.length === 0
            ? strings.t(M.allAbove, { ppi: LOW_RES_PPI })
            : strings.t(M.someBelow, {
                low: low.length,
                total: measured.length,
                ppi: LOW_RES_PPI,
              })}
      </span>
      {low.map((l, i) => (
        <span
          key={`${l.hostSelfId}-${i}`}
          className="pg-ui-xs"
          data-preflight-low-res
        >
          {l.uri.split("/").pop() ?? l.uri} · {Math.round(l.effectivePpi ?? 0)}{" "}
          ppi
        </span>
      ))}
      <span className="pg-ui-xs" style={{ color: "var(--pg-muted-fg)" }}>
        {strings.t(M.bleedNotChecked)}
      </span>
    </div>
  );
}

function GroupKicker({
  groupKey,
  label,
  count,
  tone,
}: {
  groupKey: string;
  label: string;
  count: number;
  tone: string;
}) {
  return (
    <div
      className="pg-label"
      data-preflight-group={groupKey}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        color: tone,
        marginTop: 2,
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: tone,
        }}
      />
      {label} · {count}
    </div>
  );
}

/** A severity group: its kicker and its findings, each opening its object
 *  or page. */
function FindingGroup({
  groupKey,
  label,
  tone,
  findings,
  all,
  names,
  cursor,
  onOpen,
}: {
  groupKey: string;
  label: string;
  tone: string;
  findings: readonly CheckFinding[];
  all: readonly CheckFinding[];
  names: ReadonlyMap<string, string>;
  cursor: number;
  onOpen: (index: number) => void;
}) {
  const strings = useStrings();
  return (
    <>
      <GroupKicker
        groupKey={groupKey}
        label={label}
        count={findings.length}
        tone={tone}
      />
      {findings.map((f) => {
        const index = all.indexOf(f);
        const where = locatorWords(strings, f, names);
        const opens = f.item !== null || f.pageIndex !== null;
        return (
          <button
            key={index}
            type="button"
            data-preflight-finding
            data-finding-code={f.code}
            data-finding-page={f.pageIndex ?? undefined}
            data-finding-item={f.item ? "" : undefined}
            aria-current={index === cursor ? "true" : undefined}
            disabled={!opens}
            title={
              where
                ? `${strings.t(M.openFinding, { where })} · ${f.code}`
                : f.code
            }
            onClick={opens ? () => onOpen(index) : undefined}
            className="pg-ui-xs"
            style={{
              display: "block",
              width: "100%",
              textAlign: "left",
              border: "1px solid var(--pg-border)",
              borderLeft: `3px solid ${tone}`,
              borderRadius: "var(--radius-sm)",
              padding: "6px 8px",
              lineHeight: 1.35,
              background:
                index === cursor
                  ? "var(--pg-selected-ref, transparent)"
                  : "transparent",
              color: "var(--pg-fg)",
              cursor: opens ? "pointer" : "default",
              font: "inherit",
            }}
          >
            <span style={{ display: "block" }}>{f.message}</span>
            <span
              data-finding-where=""
              style={{ display: "flex", gap: 6, marginTop: 2 }}
            >
              {where && <span>{where}</span>}
              <span style={{ color: "var(--pg-text-secondary)" }}>
                {strings.t(CHECK.sourcePdf)}
              </span>
            </span>
          </button>
        );
      })}
    </>
  );
}
