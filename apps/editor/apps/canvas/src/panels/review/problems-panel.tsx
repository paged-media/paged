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

// Problems panel (paged.web W-05) — the host surface that consumes
// `host.diagnostics`. Every loaded bundle's `diagnostics.set/clear`
// fans out (via the injected sink) into `problems-store`; this panel
// lists them — (severity, source, message, location) — in one place,
// closing the "diagnostics only surfaced inline in the plugin's own
// panel" gap.
//
// Click-to-focus: clicking a problem focuses the OWNING bundle's panel
// (resolved from the panel registry by namespace). Document-location
// focus (jump the canvas to the offending frame/line) is a follow-up —
// the `Diagnostic` location type carries `source`/`line`, not a
// document ref, so there is nothing to navigate to yet (noted in
// BREAKAGE_LOG W-05).
//
// Direct Layout PN-2 (the brief's 22.15): it is "Activity and errors", the
// record of what commands, saving, imports and system events did not do:
// an operation's unresolved failure, a refusal from the recent log, and a
// bundle's diagnostics. What is wrong with the publication itself (a
// missing link or font, overset text) is Preflight's, counted live there:
// one link says how many, so nothing is counted twice and an empty log
// never reads as a clean publication.

import { useEffect, useState, useSyncExternalStore } from "react";
import { changesTheDocument } from "@paged-media/client";

import {
  createValueStore,
  scoped,
  useCanvasClient,
  useCockpitActions,
  useEditorScope,
  useFeedbackSnapshot,
  useOperationFeedback,
  usePublicationIssues,
  useRegistries,
  type FeedbackAction,
  type OperationOutcome,
  type OperationReport,
  type RetryRequest,
} from "@paged-media/shell";

import { useProblems, type ProblemEntry } from "./problems-store";
import { COMPAT_REPORT_PANEL } from "./compatibility-report-store";
import { font, radius, space } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.problemsPanel", {
  title: "Activity and errors",
  empty: "No errors from commands, saving, imports or system events.",
  refused: "{action}: {reason}",
  refusedPlain: "{action}: not done",
  preflight:
    "Preflight: {count, plural, =0 {no publication issues} one {# publication issue} other {# publication issues}}",
  preflightOverset:
    "Preflight: {count, plural, one {# publication issue} other {# publication issues}}, {overset, plural, one {# overset story} other {# overset stories}}",
  preflightTitle: "Open Preflight, where the publication's issues are checked",
  dismiss: "Dismiss",
  retry: "Retry",
  retryTitle: "Run it again on the same objects, now that they are free",
  differences:
    "{count, plural, one {# difference from the source file} other {# differences from the source file}}: see the compatibility report",
  summary:
    "{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}",
});

const DOT: Record<ProblemEntry["severity"], string> = {
  error: "var(--status-error)",
  warning: "var(--status-review)",
  info: "var(--status-info)",
};

const kicker: React.CSSProperties = {
  font: `700 10px ${font.sans}`,
  letterSpacing: font.trackingWide,
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: `0 0 ${space[2]}`,
};

/** A problem the document itself has, with the panel that fixes it; an
 *  operation's unresolved failure (editor ADR "Operation feedback") with
 *  its remedy and its key, to dismiss it. */
type ListedProblem = ProblemEntry & {
  panel?: string;
  remedy?: FeedbackAction;
  feedbackKey?: string;
  /** A refusal from the log, dismissed here alone. */
  refusal?: OperationReport;
};

/** The outcomes of an operation that did not run: refused, not offered
 *  here, a wrong value or a conflict. Failures reach `problems` already. */
const REFUSALS: ReadonlySet<OperationOutcome> = new Set([
  "blocked",
  "unsupported",
  "invalid-input",
  "conflict",
]);

/** The refusals this editor's activity list was asked to forget. */
const DISMISSED = scoped("activityDismissed", () =>
  createValueStore<ReadonlySet<OperationReport>>(new Set()),
);

/** The recent refusals not yet dismissed, newest first, one per key. */
function refusalsOf(
  log: readonly OperationReport[],
  dismissed: ReadonlySet<OperationReport>,
): OperationReport[] {
  const seen = new Set<string>();
  const out: OperationReport[] = [];
  for (let i = log.length - 1; i >= 0; i--) {
    const r = log[i]!;
    if (!REFUSALS.has(r.outcome) || dismissed.has(r)) continue;
    const key = r.key ?? `${r.source ?? ""}|${r.action}|${r.reason ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/** Editor ADR 1222 — a bundle's loss rows (one per loss entry) are one
 *  row here, "N differences", that opens the compatibility report, where
 *  each is explained and located. Other rows stay as they are. */
function consolidateLosses(
  entries: readonly ProblemEntry[],
  t: (
    key: string,
    params?: Readonly<Record<string, string | number>>,
  ) => string,
): ListedProblem[] {
  const out: ListedProblem[] = [];
  const groups = new Map<string, ListedProblem & { count: number }>();
  for (const e of entries) {
    if (!e.loss) {
      out.push(e);
      continue;
    }
    const id = `${e.bundleId} ${e.key}`;
    const group = groups.get(id);
    if (group) {
      group.count += Math.max(1, e.loss.count);
      if (e.severity === "warning") group.severity = "warning";
      continue;
    }
    const next = {
      ...e,
      severity: e.severity,
      count: Math.max(1, e.loss.count),
      panel: COMPAT_REPORT_PANEL,
    };
    groups.set(id, next);
    out.push(next);
  }
  for (const g of groups.values())
    g.message = t(M.differences, { count: g.count });
  return out;
}

export function ProblemsPanel() {
  const cockpitActions = useCockpitActions();
  const strings = useStrings();
  const store = useProblems();
  const reported = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.snapshot,
  );
  const scope = useEditorScope();
  const dismissedStore = scope.get(DISMISSED);
  const dismissed = useSyncExternalStore(
    dismissedStore.subscribe,
    dismissedStore.get,
    dismissedStore.get,
  );
  const snapshot = useFeedbackSnapshot();
  // The publication's own issues, counted where Preflight counts them.
  const { issues } = usePublicationIssues();
  const publicationIssues = issues.filter((i) => i.severity !== "info").length;
  // Overset text is named: it is the issue a refused fit or a dismissed
  // row is most often mistaken for (the brief's 22.15).
  const overset = issues.filter((i) => i.kind === "overset").length;
  // UX audit F-02: an operation that failed and left an issue (a file that
  // did not open, a failed save) is listed until resolved or dismissed.
  const feedback = useOperationFeedback();
  const operations: ListedProblem[] = snapshot.problems.map((p) => ({
    severity: p.report.outcome === "fatal-failure" ? "error" : "warning",
    message: [p.text.headline, p.text.change].filter(Boolean).join(" "),
    source: p.report.source,
    bundleId: p.report.source ?? "paged.editor",
    key: p.key,
    remedy: p.report.remedy,
    feedbackKey: p.key,
  }));
  const refusals: ListedProblem[] = refusalsOf(snapshot.log, dismissed).map(
    (r) => ({
      severity: "warning",
      message: r.reason
        ? strings.t(M.refused, { action: r.action, reason: r.reason })
        : strings.t(M.refusedPlain, { action: r.action }),
      source: r.source,
      bundleId: r.source ?? "paged.editor",
      key: r.key ?? r.action,
      remedy: r.remedy,
      refusal: r,
    }),
  );
  const problems: ListedProblem[] = [
    ...operations,
    ...refusals,
    ...consolidateLosses(reported, strings.t),
  ];
  const dismiss = (p: ListedProblem) => {
    if (p.feedbackKey) feedback.resolve(p.feedbackKey);
    else if (p.refusal)
      dismissedStore.set(new Set([...dismissedStore.get(), p.refusal]));
  };
  const registries = useRegistries();

  // The bundle's primary panel: first registered panel whose id sits
  // under the bundle namespace (`media.paged.web` → `…web.panel.…`).
  const panelForBundle = (bundleId: string): string | undefined =>
    registries.panels.list().find((p) => p.id.startsWith(bundleId + "."))?.id;

  const focus = (entry: ListedProblem) => {
    if (entry.remedy) {
      feedback.runAction(entry.remedy);
      return;
    }
    const panelId = entry.panel ?? panelForBundle(entry.bundleId);
    if (panelId) cockpitActions.openPanel?.(panelId);
  };

  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.filter((p) => p.severity === "warning").length;

  return (
    <div
      data-problems-panel
      style={{
        padding: space[3],
        font: `12px ${font.sans}`,
        color: "var(--pg-fg)",
      }}
    >
      <div style={kicker}>{strings.t(M.title)}</div>
      <button
        type="button"
        data-activity-preflight={publicationIssues}
        data-activity-overset={overset}
        title={strings.t(M.preflightTitle)}
        onClick={() => cockpitActions.openPanel?.("paged.preflight")}
        style={linkStyle}
      >
        {overset > 0
          ? strings.t(M.preflightOverset, { count: publicationIssues, overset })
          : strings.t(M.preflight, { count: publicationIssues })}
      </button>
      {problems.length === 0 ? (
        <p
          data-problems-empty
          style={{ margin: 0, color: "var(--pg-muted-fg)" }}
        >
          {strings.t(M.empty)}
        </p>
      ) : (
        <>
          <p
            data-problems-summary
            style={{
              margin: `0 0 ${space[2]}`,
              color: "var(--pg-muted-fg)",
              font: `11px ${font.mono}`,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {strings.t(M.summary, { errors, warnings })}
          </p>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {problems.map((p, i) => (
              <li key={i} style={{ display: "flex", alignItems: "baseline" }}>
                <button
                  type="button"
                  data-problem
                  data-problem-severity={p.severity}
                  data-problem-bundle={p.bundleId}
                  onClick={() => focus(p)}
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: space[2],
                    width: "100%",
                    textAlign: "left",
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                    padding: "4px 2px",
                    borderRadius: radius.sm,
                    font: `11px/1.5 ${font.mono}`,
                    color: "var(--pg-fg)",
                  }}
                >
                  <span
                    aria-hidden
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: radius.full,
                      background: DOT[p.severity],
                      flex: "none",
                      transform: "translateY(1px)",
                    }}
                  />
                  <span style={{ flex: 1 }}>
                    <span data-problem-message>{p.message}</span>
                    <span
                      data-problem-location
                      style={{ color: "var(--pg-muted-fg)", marginLeft: 6 }}
                    >
                      {p.feedbackKey || p.refusal ? "" : (p.source ?? p.key)}
                      {p.line !== undefined ? `:${p.line}` : ""}
                    </span>
                  </span>
                </button>
                {p.refusal?.retry ? (
                  <RetryButton
                    request={p.refusal.retry}
                    onRetry={() => {
                      const r = p.refusal!.retry!;
                      dismiss(p);
                      void registries.commands.invoke(r.command, r.args);
                    }}
                  />
                ) : null}
                {(p.feedbackKey || p.refusal) && (
                  <button
                    type="button"
                    data-problem-dismiss
                    aria-label={strings.t(M.dismiss)}
                    title={strings.t(M.dismiss)}
                    onClick={() => dismiss(p)}
                    style={dismissStyle}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Whether a refused operation can run again as it was (Direct Layout
 *  22.15): every object it acted on still exists and none is locked, as
 *  the engine explains them; re-read whenever the document changes. A
 *  read that fails counts as gone. */
function useRetryable(request: RetryRequest): boolean {
  const client = useCanvasClient();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    const check = () => {
      void Promise.all(
        request.targets.map((id) =>
          client.explain(id).then(
            (e) => !e.lock.locked,
            () => false,
          ),
        ),
      ).then((free) => {
        if (live) setReady(free.length > 0 && free.every(Boolean));
      });
    };
    check();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) check();
    });
    return () => {
      live = false;
      off();
    };
  }, [client, request]);
  return ready;
}

/** Retry, shown only while the operation can run again as it was. */
function RetryButton({
  request,
  onRetry,
}: {
  request: RetryRequest;
  onRetry: () => void;
}) {
  const strings = useStrings();
  if (!useRetryable(request)) return null;
  return (
    <button
      type="button"
      data-problem-retry
      title={strings.t(M.retryTitle)}
      onClick={onRetry}
      style={{ ...dismissStyle, color: "var(--pg-link)" }}
    >
      {strings.t(M.retry)}
    </button>
  );
}

const linkStyle: React.CSSProperties = {
  display: "block",
  margin: `0 0 ${space[2]}`,
  padding: 0,
  border: "none",
  background: "transparent",
  color: "var(--pg-link)",
  textDecoration: "underline",
  cursor: "pointer",
  font: `12px ${font.sans}`,
  textAlign: "left",
};

const dismissStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--pg-muted-fg)",
  cursor: "pointer",
  padding: "0 4px",
  font: `13px ${font.sans}`,
};
