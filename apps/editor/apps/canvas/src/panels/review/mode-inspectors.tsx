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

// Cockpit — the single RIGHT inspectors for the non-design modes
// (kit right-panels.jsx: StoryInspector, PreflightInspector/Output
// Readiness, ReviewInspector). Kit shape, real data where the wire
// carries it, visible seams elsewhere. The story inspector is the Story
// status of Direct Layout 17.12 (panels/type/story-status.tsx).

import { Suspense, useState } from "react";
import { CommentsPanel } from "../lazy-panels";
import {
  LOW_RES_PPI,
  chooseOutputJob,
  isPdfX,
  useOutputColour,
  CockpitPanelHeader,
  CockpitSection,
  formStandardLabel,
  Icon,
  lazyPart,
  outputJobChoices,
  PAGED_FILE_PUBLICATION_SETUP,
  type PanelProps,
  StatusPill,
  useCockpitActions,
  useCollection,
  useDocumentMeta,
  useDocumentStats,
  useEditorScope,
  useOutputJob,
  usePaged,
  useScreenMode,
  outputIntentLabel,
} from "@paged-media/shell";
import type { ElementId, FontSummary, LinkSummary } from "@paged-media/client";
import { KitSelect, formatLength, useDocumentUnit } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { hostElement } from "../../issues/publication-issues";
import { revealItems } from "../../issues/reveal-targets";
import { configuredBleed, useJobFacts } from "../output/job-check";
import { usePrintFindings } from "../output/print-check";

// The story's status (Direct Layout 17.12) loads the first time the Story
// inspector shows it.
const StoryStatus = lazyPart(() =>
  import("../type/story-status").then((m) => ({ default: m.StoryStatus })),
);

const M = defineMessages("app.cockpitModeInspectors", {
  story: "Story",
  stories: "{count, plural, one {# story} other {# stories}}",
  cmyk: "Output intent",
  notRequired: "{detail} · not required for {standard}",
  choose: "Choose profile…",
  fonts: "All fonts available",
  ok: "ok",
  missing: "{count} missing",
  links: "All links present",
  ppi: "Images ≥ {ppi} PPI",
  lowRes: "{count} low-res",
  unknown: "{count} unknown",
  bleed: "Artwork at bleed",
  inspect: "Inspect",
  inspectTitle:
    "Show the page edges with the bleed: a bleed setting does not certify the artwork reaches it",
  bleedShort: "does not fill it",
  print: "Print check",
  printRun: "Check…",
  printEarlier: "earlier check",
  printFound: "{count, plural, one {# finding} other {# findings}}",
  printOpen: "Open the print check in Preflight",
  bleedConfigured: "Bleed configured · {length}",
  bleedNone: "Bleed configured · none",
  title: "Output readiness",
  ready: "{standard} ready",
  notReady: "Not ready",
  unverified: "Unverified",
  checklist: "Requirements · {standard}",
  job: "Check job",
  lastUsed: "Options as last used",
  required: "Required format · {standard}",
  blocked: "Export blocked. {reason}",
  x4Blocked: "Choose a CMYK output intent for this job.",
  passed: "Passed checks · {count, plural, one {# check} other {# checks}}",
  showUnknown: "Show the placements whose resolution is unknown",
  color: "Color",
  colorBody:
    "Profile, rendering intent and ink limits read from the document's " +
    "color settings — see the Color settings panel.",
  review: "Review",
  reviewSections: "Review",
  reviewComments: "Comments",
  reviewCompare: "Compare",
  compareBody:
    "Compare the document with a checkpoint: its items, pictures, text " +
    "and formatting, side by side, without changing either.",
  compareOpen: "Choose a checkpoint…",
});

/** Placements with no pixel grid of their own — a resolution check
 *  does not apply to them. */
const VECTOR_PLACEMENT = /\.(pdf|ai|eps|svg)$/i;

/** Content mode — Story status (the Direct Layout brief's 17.12, Story
 *  → Fit): the document's story count, and the selected story's live
 *  fit, chain, final frame, language and page growth (StoryStatus). */
export function StoryInspectorPanel(_props: PanelProps) {
  const strings = useStrings();
  const stats = useDocumentStats();
  return (
    <div
      data-story-inspector-panel
      style={{ overflowY: "auto", height: "100%" }}
    >
      <CockpitPanelHeader
        title={strings.t(M.story)}
        action={
          stats ? (
            <span className="pg-mono-meta">
              {strings.t(M.stories, { count: stats.stories })}
            </span>
          ) : undefined
        }
      />
      <Suspense fallback={null}>
        <StoryStatus />
      </Suspense>
    </div>
  );
}

/** A single output-readiness check. `pass` null = the data source
 *  isn't wired (honest seam); true/false = a real verdict; "unknown" = the
 *  check ran but the document does not carry what it measures, so it can
 *  neither pass nor fail. */
interface ReadinessCheck {
  key: string;
  label: string;
  pass: boolean | null | "unknown";
  /** Whether the job needs it: a check the job does not need is shown,
   *  and never blocks. */
  required: boolean;
  /** Mono detail shown on the right when the check has run. */
  detail?: string;
  /** What the detail does (open the affected placements, the bleed). */
  action?: { label: string; title: string; run: () => void };
}

/** Prepress mode — output readiness (the brief's 21.07; Output job →
 *  Requirements). The target is labelled at the top and switched there:
 *  the job decides which requirements block its export (a PDF/X-4 job
 *  needs an output intent, a PDF 1.7 proof does not), and a job chosen by
 *  name is never moved to another standard behind the user's back. The
 *  live rows read the same wire summaries Health and Preflight do; a
 *  configured bleed is a fact of the job, and whether the artwork reaches
 *  it is the check still to do (Inspect shows the page edges). An unknown
 *  resolution opens the placements it is about. */
export function OutputReadinessPanel(_props: PanelProps) {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = usePaged();
  const cockpit = useCockpitActions();
  const unit = useDocumentUnit();
  const meta = useDocumentMeta();
  const fonts = useCollection<FontSummary>("fonts");
  const links = useCollection<LinkSummary>("links");
  const chosen = useOutputJob();
  const colour = useOutputColour();
  const { job, facts, blockers } = useJobFacts();
  const screenMode = useScreenMode();
  // The engine's print check (ADR 1258), when it ran on this document.
  const checkedPrint = usePrintFindings();
  const printCurrent = checkedPrint.answered && !checkedPrint.recheck;
  const printErrors = checkedPrint.findings.some((f) => f.severity === "error");
  const bleedShort = checkedPrint.findings.some(
    (f) => f.code === "print.bleed" || f.code === "print.bleedArt",
  );
  // The presets as stored when the panel opened (the dialog saves new ones).
  const [choices] = useState(() => outputJobChoices(scope, strings.t));
  const loaded = meta != null && meta.pageCount > 0;
  // The print-output facts (ADR 266): the Prepress bar's chip reads the
  // same derivation, so the row and the chip cannot disagree.
  const print = facts.print;
  const standard = formStandardLabel(job.form);
  const pdfx = isPdfX(job.form.standard);

  const missingFonts = fonts ? fonts.filter((f) => f.isMissing).length : null;
  const missingLinks = links
    ? links.filter((l) => l.status === "missing").length
    : null;
  const lowRes = links
    ? links.filter(
        (l) => l.effectivePpi != null && l.effectivePpi < LOW_RES_PPI,
      ).length
    : null;
  // A picture whose pixels the engine does not know (a file only the host
  // resolves; the rest it measures, engine ADR 1397) has an UNKNOWN
  // resolution. Counting only the known-low ones read "ok" for a document
  // whose every image was unmeasured. Missing links are the links check's finding, and a
  // vector placement has no pixels to count.
  const unknownLinks = links
    ? links.filter(
        (l) =>
          l.status !== "missing" &&
          l.effectivePpi == null &&
          !VECTOR_PLACEMENT.test(l.uri),
      )
    : null;
  const ppiUnknown = unknownLinks ? unknownLinks.length : null;
  const showUnknown = () => {
    const items = (unknownLinks ?? [])
      .map(hostElement)
      .filter((e): e is ElementId => e !== null);
    void revealItems(
      paged,
      {
        invoke: (id, payload) => paged.registries.commands.invoke(id, payload),
      },
      items,
    );
  };
  const bleedOn = screenMode.screenMode === "bleed";

  const cmykDetail = outputIntentLabel(print);
  const checks: ReadinessCheck[] = [
    {
      key: "cmyk",
      label: strings.t(M.cmyk),
      pass: loaded ? print.intentActive : null,
      required: pdfx,
      detail: !loaded
        ? undefined
        : pdfx || print.intentActive
          ? cmykDetail
          : strings.t(M.notRequired, { detail: cmykDetail, standard }),
      action:
        loaded &&
        pdfx &&
        !print.intentActive &&
        job.form.outputIntentProfile === ""
          ? {
              label: strings.t(M.choose),
              title: strings.t(M.x4Blocked),
              run: () =>
                void paged.registries.commands.invoke(
                  PAGED_FILE_PUBLICATION_SETUP,
                  { section: "color" },
                ),
            }
          : undefined,
    },
    {
      key: "fonts",
      label: strings.t(M.fonts),
      pass: missingFonts == null ? null : missingFonts === 0,
      required: true,
      detail:
        missingFonts == null
          ? undefined
          : missingFonts === 0
            ? strings.t(M.ok)
            : strings.t(M.missing, { count: missingFonts }),
    },
    {
      key: "links",
      label: strings.t(M.links),
      pass: missingLinks == null ? null : missingLinks === 0,
      required: true,
      detail:
        missingLinks == null
          ? undefined
          : missingLinks === 0
            ? strings.t(M.ok)
            : strings.t(M.missing, { count: missingLinks }),
    },
    {
      key: "ppi",
      label: strings.t(M.ppi, { ppi: LOW_RES_PPI }),
      pass:
        lowRes == null || ppiUnknown == null
          ? null
          : lowRes > 0
            ? false
            : ppiUnknown > 0
              ? "unknown"
              : true,
      required: true,
      detail:
        lowRes == null || ppiUnknown == null
          ? undefined
          : lowRes > 0
            ? strings.t(M.lowRes, { count: lowRes })
            : ppiUnknown > 0
              ? strings.t(M.unknown, { count: ppiUnknown })
              : strings.t(M.ok),
      action:
        lowRes === 0 && (ppiUnknown ?? 0) > 0
          ? {
              label: strings.t(M.unknown, { count: ppiUnknown ?? 0 }),
              title: strings.t(M.showUnknown),
              run: showUnknown,
            }
          : undefined,
    },
    // The print check measures whether the artwork fills the bleed; until
    // it ran on the document as it stands, Inspect shows the page edges.
    {
      key: "bleed",
      label: strings.t(M.bleed),
      pass: loaded && printCurrent ? !bleedShort : null,
      required: false,
      detail: bleedShort ? strings.t(M.bleedShort) : strings.t(M.ok),
      action:
        loaded && !printCurrent
          ? {
              label: strings.t(M.inspect),
              title: strings.t(M.inspectTitle),
              run: () => screenMode.setScreenMode(bleedOn ? "normal" : "bleed"),
            }
          : undefined,
    },
    {
      key: "print",
      label: strings.t(M.print),
      pass:
        !loaded || !checkedPrint.answered
          ? null
          : checkedPrint.recheck
            ? "unknown"
            : !printErrors,
      required: false,
      detail: strings.t(M.ok),
      action:
        loaded && !(printCurrent && checkedPrint.findings.length === 0)
          ? {
              label: !checkedPrint.answered
                ? strings.t(M.printRun)
                : checkedPrint.recheck
                  ? strings.t(M.printEarlier)
                  : strings.t(M.printFound, {
                      count: checkedPrint.findings.length,
                    }),
              title: strings.t(M.printOpen),
              run: () => cockpit.openPanel?.("paged.preflight"),
            }
          : undefined,
    },
  ];

  // The verdict is the job's: what it requires, of the live checks. A
  // blocker refuses the export; an unverified check does not fail the
  // document, but it cannot declare it ready either.
  const liveChecks = checks.filter((c) => c.pass != null && c.required);
  const blocked = loaded && blockers.length > 0;
  const anyFail = blocked || liveChecks.some((c) => c.pass === false);
  const allPass = liveChecks.every((c) => c.pass === true);
  const passed = liveChecks.filter((c) => c.pass === true).length;
  const bleed = configuredBleed(job.form, facts.pages?.[0] ?? null);

  return (
    <div
      data-output-readiness-panel
      data-output-job={job.preset}
      data-output-standard={job.form.standard}
      style={{ overflowY: "auto", height: "100%" }}
    >
      <CockpitPanelHeader
        title={strings.t(M.title)}
        action={
          loaded ? (
            <StatusPill
              tone={allPass && !anyFail ? "ready" : anyFail ? "warn" : "info"}
              testId="readiness-x4"
            >
              {anyFail
                ? strings.t(M.notReady)
                : allPass
                  ? strings.t(M.ready, { standard })
                  : strings.t(M.unverified)}
            </StatusPill>
          ) : undefined
        }
      />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          padding: "0 14px 10px",
        }}
      >
        <label className="pg-label" htmlFor="output-readiness-job">
          {strings.t(M.job)}
        </label>
        <KitSelect
          id="output-readiness-job"
          data-output-job-select=""
          value={chosen.preset}
          onChange={(e) =>
            chooseOutputJob(scope, e.target.value, strings.t, colour)
          }
        >
          <option value="custom">{strings.t(M.lastUsed)}</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </KitSelect>
        <span className="pg-ui-xs" data-output-required={job.form.standard}>
          {strings.t(M.required, { standard })}
        </span>
        {blocked &&
          blockers.map((b) => (
            <span
              key={b.id}
              className="pg-ui-xs"
              data-output-blocked={b.id}
              style={{ color: "var(--status-error)" }}
            >
              {strings.t(M.blocked, {
                reason: b.id === "standard" ? strings.t(M.x4Blocked) : b.text,
              })}
            </span>
          ))}
      </div>
      <CockpitSection title={strings.t(M.checklist, { standard })}>
        {checks.map((c) => (
          <ReadinessRow key={c.key} check={c} />
        ))}
        {loaded && (
          <span
            className="pg-ui-xs pg-value"
            data-readiness-fact="bleed-configured"
            style={{ display: "block", padding: "6px 0" }}
          >
            {bleed === null
              ? strings.t(M.bleedNone)
              : strings.t(M.bleedConfigured, {
                  length: bleed.map((pt) => formatLength(pt, unit)).join(" / "),
                })}
          </span>
        )}
        {loaded && (
          <span
            className="pg-ui-xs"
            data-readiness-passed={passed}
            style={{ display: "block" }}
          >
            {strings.t(M.passed, { count: passed })}
          </span>
        )}
      </CockpitSection>
      <CockpitSection title={strings.t(M.color)} defaultOpen={false}>
        <span className="pg-ui-xs" style={{ lineHeight: 1.45 }}>
          {strings.t(M.colorBody)}
        </span>
      </CockpitSection>
    </div>
  );
}

function ReadinessRow({ check }: { check: ReadinessCheck }) {
  const seam = check.pass == null;
  const unknown = check.pass === "unknown";
  return (
    <div
      data-readiness-row={check.key}
      data-readiness-pass={seam ? undefined : String(check.pass)}
      data-readiness-required={check.required ? undefined : "false"}
      data-seam={seam ? "" : undefined}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        padding: "6px 0",
        opacity: seam ? 0.55 : 1,
      }}
    >
      {seam ? (
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: "var(--status-draft)",
            marginLeft: 3,
            marginRight: 4,
            flexShrink: 0,
          }}
        />
      ) : (
        <Icon
          name={unknown ? "ui-warn" : check.pass ? "ui-check" : "ui-x"}
          size={14}
          style={{
            color: unknown
              ? "var(--status-review)"
              : check.pass
                ? "var(--status-approved)"
                : "var(--status-error)",
            flexShrink: 0,
          }}
        />
      )}
      <span style={{ fontSize: 12.5, fontFamily: "var(--font-sans)" }}>
        {check.label}
      </span>
      {check.action ? (
        <button
          type="button"
          data-readiness-action={check.key}
          title={check.action.title}
          onClick={check.action.run}
          className="pg-mono-meta"
          style={{
            marginLeft: "auto",
            border: "none",
            background: "transparent",
            padding: 0,
            color: "var(--pg-link)",
            cursor: "pointer",
            font: "inherit",
          }}
        >
          {check.action.label}
        </button>
      ) : (
        <span className="pg-mono-meta" style={{ marginLeft: "auto" }}>
          {seam ? "—" : (check.detail ?? "")}
        </span>
      )}
    </div>
  );
}

/** Review mode's inspector (Direct Layout PN-2, the brief's 22.16): the
 *  document's comment threads and the compare with a checkpoint (editor
 *  ADR 1234), the two review surfaces the editor has. There is no
 *  approval control: approving waits for a collaboration backend, and a
 *  control that cannot approve would be a fake. A reply typed in a thread
 *  is kept while the other section or thread is open. */
export function ReviewInspectorPanel(_props: PanelProps) {
  const strings = useStrings();
  const actions = useCockpitActions();
  const [section, setSection] = useState<"comments" | "compare">("comments");
  const tabs = [
    ["comments", M.reviewComments],
    ["compare", M.reviewCompare],
  ] as const;
  return (
    <div
      data-review-inspector-panel
      data-review-section={section}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
      }}
    >
      <CockpitPanelHeader title={strings.t(M.review)} />
      <div
        role="tablist"
        aria-label={strings.t(M.reviewSections)}
        style={{ display: "flex", gap: 4, padding: "4px 12px" }}
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            data-review-tab={id}
            onClick={() => setSection(id)}
            style={{
              border: "1px solid var(--pg-border)",
              borderRadius: "var(--radius-sm)",
              padding: "2px 10px",
              fontSize: 12,
              background:
                section === id ? "var(--pg-selected-ref)" : "transparent",
              color: "var(--pg-fg)",
              cursor: "pointer",
            }}
          >
            {strings.t(label)}
          </button>
        ))}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {section === "comments" ? (
          <CommentsPanel />
        ) : (
          <div
            data-review-compare
            style={{ display: "grid", gap: 8, padding: 12, fontSize: 12 }}
          >
            <span>{strings.t(M.compareBody)}</span>
            <button
              type="button"
              data-review-compare-open
              onClick={() => actions.openPanel?.("paged.library")}
              style={{ justifySelf: "start" }}
            >
              {strings.t(M.compareOpen)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
