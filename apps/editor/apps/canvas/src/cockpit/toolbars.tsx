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

// Cockpit — the six mode-specific ContextToolbar left segments
// (styleguide D4; the kit's chrome.jsx ContextToolbar is the
// reference). REAL where the engine delivers — every pill drives a
// live action against an already-shipped capability:
//
//   • Design   — the selection-aware control bar (page · geometry ·
//                text formatting) + the Preview toggle.
//   • Content  — selection-aware quick-raises of the Character /
//                Paragraph formatting docks; the style-apply tabs;
//                a live caret/range readout (honest-disabled with a
//                tooltip when there is no text selection).
//   • Prepress — the real working-space chip, a live preflight badge
//                (the output job's PDF check: its counts while it holds,
//                "Changed since check" once an edit or a job change
//                retires it), a Validate pill that checks the job through
//                the REAL PDF pipeline, and a Bleed screen-mode toggle.
//   • Data     — raises the Field-mapping dock (real focus); the
//                source/generate pills are HONEST seams (no data-
//                publishing engine yet).
//   • Review   — raises the Comments dock (real focus); approve /
//                request-changes / compare are HONEST seams (no
//                collaboration backend yet).
//   • Export   — drives the REAL PDF dialog plus the live Page-images
//                and IDML outputs (selects the target + raises the
//                Export Center; the run actions live there, W2.6). The
//                PDF group states the job it would write — preset,
//                standard, pages, profile — and its check status, and
//                "Review issue" goes to the first finding (the brief's
//                09.73). A picker never writes a file.
//
// "soon" chips mark the deliberate honest reductions — visible,
// disabled, never fake-interactive (brand honesty rule). A pill is
// only a `Soon` when there is genuinely no backend to drive.

import { useState, type ReactNode } from "react";
import {
  CHECK,
  Icon,
  findingCounts,
  locatorWords,
  nextIssueIndex,
  notifyExportPdfDialog,
  useEditorScope,
  printOutputFacts,
  printStandardReason,
  formatWords,
  pagesWords,
  useCanvasClient,
  useCollection,
  useContentSelection,
  useDocument,
  useDocumentMeta,
  useOptionalCockpitState,
  useScreenMode,
  workingProfileLabel,
  type ModeToolbarProps,
} from "@paged-media/shell";

import {
  imageExportPlan,
  reportImageExport,
  runImageExport,
  setSelectedExportTarget,
  useImageSettings,
  useSelectedExportTarget,
} from "../panels/output/export-targets";
import { useJobCheck, useRevealFinding } from "../panels/output/job-check";
import { useObjectNames } from "../panels/output/object-names";
import { defineMessages, useStrings } from "@paged-media/strings";
import { artboardNameOf, type PageSummaryLike } from "@paged-media/tools";

const M = defineMessages("app.cockpitToolbars", {
  soon: "soon",
  noTextSelection: "No text selection",
  textSelected: "Text selected",
  caretPlaced: "Caret placed",
  character: "Character",
  characterDisabled: "Place the caret in text to format characters",
  paragraph: "Paragraph",
  paragraphDisabled: "Place the caret in text to format paragraphs",
  styles: "Styles",
  stylesDisabled: "Place the caret in text to apply a paragraph style",
  document: "document",
  documentPages: "{name} · {count, plural, one {# page} other {# pages}}",
  preflight: "Preflight",
  errors: "{count, plural, one {# error} other {# errors}}",
  warnings: "{count, plural, one {# warning} other {# warnings}}",
  noIssues: "No issues",
  changedSinceCheck: "Changed since check",
  workingProfile: "Working CMYK profile",
  noWorkingProfile: "No working CMYK profile",
  validateTitle: "Check the output job through the real PDF pipeline",
  openFirstFinding: "Open the first finding's object",
  validating: "Validating…",
  validate: "Validate",
  lastResult: "Last preflight result",
  runValidate: "Run Validate to see findings",
  normalView: "Back to normal view",
  showBleed: "Show the bleed area",
  bleed: "Bleed",
  dataWorkspaceTitle:
    "Data workspace — connect, choose records, bind, preview, validate, publish",
  dataWorkspace: "Data workspace",
  comments: "Comments",
  approve: "Approve",
  requestChanges: "Request changes",
  compareVersions: "Compare versions",
  exportPdfTitle: "Export a print PDF (PDF/X-4)",
  exportPdf: "Export PDF…",
  pageImages: "Page images",
  web: "Web",
  pdfJob: "PDF job",
  reviewIssue: "Review issue",
  reviewIssueTitle: "Open Preflight at the job's first finding",
  reviewFinding: "Open Preflight at the first finding: {finding} ({where})",
  checkFirst: "Check the job before reviewing its findings",
  exportBlocked: "Export blocked",
  lastResultBasis: "Last result: {line}",
  pdfTarget: "PDF",
  pdfTargetTitle: "Export the PDF job",
  imagesTargetTitle: "Export pages as images",
  imagePlan: "{count, plural, one {# file} other {# files}} · {w} × {h} px",
  imagePlanMixed:
    "{count, plural, one {# file} other {# files}} · {sizes} sizes, {w} × {h} px first",
  imageNamesUnique: "Names unique",
  imageNamesCollide: "{name} would be written twice",
  imageRangeNone: "The range names no page",
  exportImages: "Export {count, plural, one {# image} other {# images}}",
  exportImagesTitle:
    "Write the planned files; nothing is written while two would share a name",
});

// ── tiny shared primitives (kit Pill/Chip styling) ─────────────

export function ToolPill(props: {
  icon: string;
  title: string;
  on?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  testId?: string;
}) {
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      title={props.title}
      disabled={props.disabled}
      // A pill that toggles says whether it is on.
      aria-pressed={props.on}
      data-cockpit-action={props.testId}
      data-on={props.on ? "" : undefined}
      onClick={props.onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: 30,
        height: 30,
        borderRadius: "var(--radius-md)",
        border: "none",
        background: props.on
          ? "var(--selected-bg)"
          : hover && !props.disabled
            ? "var(--hover)"
            : "transparent",
        color: props.on ? "var(--pg-primary)" : "var(--chrome-icon)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: props.disabled ? "default" : "pointer",
        opacity: props.disabled ? 0.45 : 1,
        flexShrink: 0,
        padding: 0,
      }}
    >
      <Icon name={props.icon} size={17} />
    </button>
  );
}

export function Chip(props: {
  icon?: string;
  children: ReactNode;
  disabled?: boolean;
  primary?: boolean;
  on?: boolean;
  title?: string;
  onClick?: () => void;
  testId?: string;
}) {
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      disabled={props.disabled}
      title={props.title}
      data-cockpit-action={props.testId}
      data-on={props.on ? "" : undefined}
      onClick={props.onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        height: 28,
        padding: "0 11px",
        borderRadius: "var(--radius-md)",
        border: props.primary
          ? "none"
          : props.on
            ? "1px solid var(--pg-primary)"
            : "1px solid var(--chrome-divider)",
        background: props.primary
          ? "var(--pg-primary)"
          : props.on
            ? "var(--selected-bg)"
            : hover && !props.disabled
              ? "var(--hover)"
              : "transparent",
        color: props.primary
          ? "var(--pg-primary-fg)"
          : props.on
            ? "var(--pg-primary)"
            : "var(--chrome-menu-text)",
        fontFamily: "var(--font-sans)",
        fontSize: 12,
        fontWeight: props.primary ? 600 : 400,
        cursor: props.disabled ? "default" : "pointer",
        opacity: props.disabled ? 0.45 : 1,
        whiteSpace: "nowrap",
      }}
    >
      {props.icon ? <Icon name={props.icon} size={14} /> : null}
      {props.children}
    </button>
  );
}

export function Sep() {
  return (
    <span
      style={{
        width: 1,
        height: 18,
        background: "var(--chrome-divider)",
        margin: "0 4px",
        flexShrink: 0,
      }}
    />
  );
}

/** "Coming soon" affordance — a stub is visibly a stub. */
function Soon({ children, icon }: { children: ReactNode; icon?: string }) {
  const strings = useStrings();
  return (
    <Chip icon={icon} disabled>
      {children}
      <span className="pg-mono-meta" style={{ fontSize: 9.5 }}>
        {strings.t(M.soon)}
      </span>
    </Chip>
  );
}

/** Raise a registered panel into the active right dock — activates
 *  the tab if the mode already seeds it, otherwise opens it as a new
 *  closable tab (same surface the panel rail uses). Returns a click
 *  handler + whether that panel is the live active tab, so a pill can
 *  reflect the real dock state. Without a cockpit state (the bar
 *  rendered outside PagedShell) the pill is disabled. */
function usePanelRaise(panelId: string): {
  raise?: () => void;
  active: boolean;
} {
  const cockpit = useOptionalCockpitState();
  if (!cockpit) return { active: false };
  const active = cockpit.activeTab === panelId;
  return {
    active,
    raise: () => {
      if (cockpit.rightTabs.includes(panelId)) cockpit.activateTab(panelId);
      else cockpit.openPanel(panelId);
    },
  };
}

/** A pill that raises a formatting dock; honest-disabled with an
 *  explanatory tooltip when its precondition (a text selection) is
 *  not met. */
function RaisePill(props: {
  panelId: string;
  icon: string;
  label: string;
  enabled: boolean;
  disabledTitle: string;
  testId: string;
}) {
  const { raise, active } = usePanelRaise(props.panelId);
  const disabled = !props.enabled || !raise;
  return (
    <Chip
      icon={props.icon}
      on={active && !disabled}
      disabled={disabled}
      title={disabled ? props.disabledTitle : props.label}
      testId={props.testId}
      onClick={raise}
    >
      {props.label}
    </Chip>
  );
}

// ── Design — the selection-aware control bar (control-bar.tsx) ──
//
// It repeated five of the rail's tools here; the row now carries the
// selection's numbers instead. Re-exported under the old name so the
// mode table and its readers keep one identifier.

export { DesignControlBar as DesignToolbar } from "./control-bar";

// ── Content — selection-aware formatting raises + live readout ──

export function ContentToolbar(_props: ModeToolbarProps) {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const { contentSelection } = useContentSelection();
  // The Type tool sets a caret/range; with neither, the formatting
  // quick-raises are honestly disabled (nothing to format).
  const hasCaret = contentSelection != null;
  const hasRange =
    contentSelection != null && contentSelection.start !== contentSelection.end;
  const selLabel = !hasCaret
    ? strings.t(M.noTextSelection)
    : hasRange
      ? strings.t(M.textSelected)
      : strings.t(M.caretPlaced);

  return (
    <>
      <RaisePill
        panelId="paged.character"
        icon="panel-character"
        label={strings.t(M.character)}
        enabled={hasCaret}
        disabledTitle={strings.t(M.characterDisabled)}
        testId="content-character"
      />
      <RaisePill
        panelId="paged.paragraph"
        icon="panel-paragraph"
        label={strings.t(M.paragraph)}
        enabled={hasCaret}
        disabledTitle={strings.t(M.paragraphDisabled)}
        testId="content-paragraph"
      />
      <Sep />
      <RaisePill
        panelId="paged.paragraph-styles"
        icon="panel-paragraph-styles"
        label={strings.t(M.styles)}
        enabled={hasCaret}
        disabledTitle={strings.t(M.stylesDisabled)}
        testId="content-styles"
      />
      <Sep />
      <span
        className="pg-mono-meta"
        data-cockpit-action="content-selection"
        data-on={hasCaret ? "" : undefined}
        title={selLabel}
        style={{ marginLeft: 2, opacity: hasCaret ? 1 : 0.55 }}
      >
        {selLabel}
      </span>
      {meta ? (
        <span className="pg-mono-meta" style={{ marginLeft: 8 }}>
          {strings.t(M.documentPages, {
            name: meta.documentName || strings.t(M.document),
            count: meta.pageCount,
          })}
        </span>
      ) : null}
    </>
  );
}

// ── Prepress — REAL working-space chip + live preflight + bleed ─

export function PrepressToolbar(_props: ModeToolbarProps) {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const screenMode = useScreenMode();
  const check = useJobCheck();
  const { view, spec } = check;
  const reveal = useRevealFinding();
  const running = view.running !== null;

  // The print-output facts (ADR 266): the PDF/X-4 checklist's "CMYK
  // working space active" row reads the same derivation. A profile the
  // document names but the editor has no bytes for reads "not loaded",
  // never as the bare name of a working space.
  const print = printOutputFacts(meta);
  const profile = workingProfileLabel(print);
  const profileActive = print.profileActive;
  const loaded = meta != null && meta.pageCount > 0;
  const bleedOn = screenMode.screenMode === "bleed";

  const { errors, warnings } = findingCounts(view.result?.findings ?? null);
  const hasRun = view.result !== null;
  const stale = view.status !== "current";
  // Direct Layout 09.72: a failed run says so (and offers Retry) whatever
  // an earlier run found; it never falls back to that earlier pass.
  const failed = view.status === "failed";
  const issueLabel = failed
    ? strings.t(CHECK.failedShort)
    : !hasRun
      ? strings.t(M.preflight)
      : stale
        ? strings.t(M.changedSinceCheck)
        : errors > 0
          ? strings.t(M.errors, { count: errors })
          : warnings > 0
            ? strings.t(M.warnings, { count: warnings })
            : strings.t(M.noIssues);
  const issueDot = failed
    ? "var(--status-error)"
    : !hasRun
      ? "var(--status-draft)"
      : stale
        ? "var(--status-review)"
        : errors > 0
          ? "var(--status-error)"
          : warnings > 0
            ? "var(--status-review)"
            : "var(--status-approved)";
  // The report kept while it no longer holds: its revision, job, standard
  // and pages, so it reads as the earlier result it is.
  const basis =
    view.result && stale && meta
      ? strings.t(M.lastResultBasis, {
          line: strings.t(CHECK.checkedLine, {
            revision: view.result.revision,
            job: [
              ...(view.result.job.name ? [view.result.job.name] : []),
              formatWords(view.result.job.format),
            ].join(" · "),
            pages: pagesWords(strings, view.result.job.range, meta.pageCount),
          }),
        })
      : null;

  // Validate checks the output job through the REAL PDF pipeline; the
  // result lands in the check-result store the Preflight panel, Health
  // and this badge read. A failure is the store's to show.
  const validate = () => {
    if (!loaded || running) return;
    void check.run();
  };

  const findings = view.result?.findings ?? [];
  const first = nextIssueIndex(findings, -1);

  return (
    <>
      {spec && meta && (
        <span
          data-prepress-job=""
          data-job-blocked={check.blockers.length > 0 ? "" : undefined}
          title={check.blockers[0]?.text}
          className="pg-ui-xs pg-value"
          style={{ marginRight: 8, whiteSpace: "nowrap" }}
        >
          {spec.name ? `${spec.name} · ` : ""}
          {formatWords(spec.format)}
          {" · "}
          {pagesWords(strings, spec.range, meta.pageCount)}
          {check.blockers.length > 0 ? ` · ${strings.t(M.exportBlocked)}` : ""}
        </span>
      )}
      <Chip
        icon="ui-target"
        testId="output-profile"
        title={
          profileActive
            ? strings.t(M.workingProfile)
            : (printStandardReason(print) ?? strings.t(M.noWorkingProfile))
        }
        disabled
      >
        {profile}
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: profileActive
              ? "var(--status-approved)"
              : "var(--status-review)",
          }}
        />
      </Chip>
      <Sep />
      <Chip
        icon="ui-warn"
        testId="prepress-validate"
        primary
        disabled={!loaded || running || !spec}
        title={strings.t(M.validateTitle)}
        onClick={() => void validate()}
      >
        {running
          ? strings.t(M.validating)
          : failed
            ? strings.t(CHECK.retry)
            : hasRun
              ? strings.t(CHECK.recheck)
              : strings.t(M.validate)}
      </Chip>
      {/* The count opens the first finding's object (the brief's 09.71). */}
      <Chip
        icon="ui-displays"
        testId="prepress-issues"
        title={
          first !== null
            ? strings.t(M.openFirstFinding)
            : hasRun
              ? strings.t(M.lastResult)
              : strings.t(M.runValidate)
        }
        disabled={first === null}
        onClick={first !== null ? () => reveal(findings[first]!) : undefined}
      >
        <span data-prepress-check={view.status}>{issueLabel}</span>
        <span
          data-prepress-issue-dot
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: issueDot,
          }}
        />
      </Chip>
      {basis && (
        <span
          data-check-basis=""
          className="pg-ui-xs pg-value"
          style={{
            marginLeft: 6,
            whiteSpace: "nowrap",
            color: "var(--pg-text-secondary)",
          }}
        >
          {basis}
        </span>
      )}
      <Sep />
      <Chip
        icon="ui-eye"
        testId="prepress-bleed"
        on={bleedOn}
        title={bleedOn ? strings.t(M.normalView) : strings.t(M.showBleed)}
        onClick={() => screenMode.setScreenMode(bleedOn ? "normal" : "bleed")}
      >
        {strings.t(M.bleed)}
      </Chip>
    </>
  );
}

// ── Data layout — REAL mapping raise + honest source/generate ──

export function DataToolbar(_props: ModeToolbarProps) {
  const strings = useStrings();
  // Editor ADR 1245 — one pill, the data workspace. Its six step tabs are
  // where the work goes (they replaced the Data sources / Bindings /
  // Dataset preview pills, which raised three panels for three of the
  // steps).
  const workspace = usePanelRaise("media.paged.data.panel.workspace");
  return (
    <Chip
      icon="ui-flow"
      testId="data-workspace"
      on={workspace.active}
      disabled={!workspace.raise}
      title={strings.t(M.dataWorkspaceTitle)}
      onClick={workspace.raise}
    >
      {strings.t(M.dataWorkspace)}
    </Chip>
  );
}

// ── Review — REAL comments raise + honest approvals ────────────

export function ReviewToolbar(_props: ModeToolbarProps) {
  const strings = useStrings();
  const { raise, active } = usePanelRaise("paged.comments");
  return (
    <>
      <Chip
        icon="ui-comment"
        testId="review-comments"
        on={active}
        disabled={!raise}
        title={strings.t(M.comments)}
        onClick={raise}
      >
        {strings.t(M.comments)}
      </Chip>
      <Sep />
      <Soon icon="ui-check">{strings.t(M.approve)}</Soon>
      <Soon icon="ui-return">{strings.t(M.requestChanges)}</Soon>
      <Soon icon="ui-history">{strings.t(M.compareVersions)}</Soon>
    </>
  );
}

// ── Export — drives the REAL PDF / image / IDML outputs ────────

export function ExportToolbar(_props: ModeToolbarProps) {
  const scope = useEditorScope();
  const strings = useStrings();
  const meta = useDocumentMeta();
  const { handle } = useDocument();
  const { spec, view, blockers } = useJobCheck();
  // Direct Layout 09.73 / 09.74: the bar exports what the target pills
  // choose. Switching writes nothing and keeps the PDF job as it is.
  const selected = useSelectedExportTarget();
  const images = selected === "image";
  const pdf = usePanelRaise("paged.preflight");
  const { errors, warnings } = findingCounts(view.result?.findings ?? null);
  const issues = errors + warnings;
  // The job's first finding, named as Preflight names it (the brief's
  // 09.71: the export summary identifies the error the Prepress count
  // opens).
  const exportFindings = view.result?.findings ?? [];
  const firstIndex = nextIssueIndex(exportFindings, -1);
  const firstFinding =
    firstIndex !== null ? (exportFindings[firstIndex] ?? null) : null;
  const firstNames = useObjectNames(
    firstFinding?.item ? [firstFinding.item] : [],
  );
  const firstWhere = firstFinding
    ? locatorWords(strings, firstFinding, firstNames)
    : null;
  const status =
    view.status === "current"
      ? strings.t(CHECK.findings, { count: issues })
      : view.status === "changed"
        ? strings.t(CHECK.changedSince)
        : view.status === "failed"
          ? strings.t(CHECK.failedShort)
          : strings.t(CHECK.notChecked);
  // The next step is the main action: with an unresolved finding of a
  // current check, Review issue; else Export PDF… (09.73).
  const review = view.status === "current" && issues > 0;
  return (
    <>
      <Chip
        icon="ui-export"
        testId="export-target-pdf"
        on={!images}
        title={strings.t(M.pdfTargetTitle)}
        onClick={() => setSelectedExportTarget(scope, "pdf-x4")}
      >
        {strings.t(M.pdfTarget)}
      </Chip>
      <Chip
        icon="ui-page"
        testId="export-image"
        on={images}
        disabled={!handle}
        title={strings.t(M.imagesTargetTitle)}
        onClick={() => setSelectedExportTarget(scope, "image")}
      >
        {strings.t(M.pageImages)}
      </Chip>
      <Sep />
      {images ? (
        <PageImagesBar />
      ) : (
        <span data-export-next={review ? "review-issue" : "export-pdf"}>
          <Chip
            icon="ui-export"
            primary={!review}
            testId="export-pdf"
            disabled={!meta}
            title={strings.t(M.exportPdfTitle)}
            onClick={() => notifyExportPdfDialog(scope, "open")}
          >
            {strings.t(M.exportPdf)}
          </Chip>
          {spec && meta && (
            <span
              data-export-pdf-job=""
              data-check-status={view.status}
              data-job-blocked={blockers.length > 0 ? "" : undefined}
              className="pg-ui-xs pg-value"
              title={strings.t(M.pdfJob)}
              style={{ marginLeft: 8, marginRight: 8, whiteSpace: "nowrap" }}
            >
              {spec.name ? `${spec.name} · ` : ""}
              {formatWords(spec.format)}
              {" · "}
              {pagesWords(strings, spec.range, meta.pageCount)}
              {" · "}
              {spec.profile ?? strings.t(CHECK.noProfile)}
              {" · "}
              {blockers.length > 0 ? strings.t(M.exportBlocked) : status}
            </span>
          )}
          <Chip
            icon="ui-warn"
            primary={review}
            testId="export-review-issue"
            disabled={!pdf.raise || view.result === null || issues === 0}
            title={
              view.result === null
                ? strings.t(M.checkFirst)
                : firstFinding
                  ? strings.t(M.reviewFinding, {
                      finding: firstFinding.message,
                      where: firstWhere ?? "",
                    })
                  : strings.t(M.reviewIssueTitle)
            }
            onClick={pdf.raise}
          >
            {strings.t(M.reviewIssue)}
          </Chip>
        </span>
      )}
      {/* IDML export moved to the paged.publish plugin exporter (ADR-022
          Phase 5) — it lives in the Export Center's plugin-exporters section,
          so there's no built-in IDML target chip here anymore. */}
      <Sep />
      <Soon icon="ui-web">{strings.t(M.web)}</Soon>
    </>
  );
}

/** The page-image target on the Export bar (Direct Layout 09.74): what the
 *  batch will write before it is enabled — the files, their pixel size,
 *  whether their names are unique — and the export itself, refused while
 *  two pages would share a name (the collision named). The settings are
 *  the Export inspector's (`useImageSettings`), the plan and the run the
 *  same functions. */
function PageImagesBar() {
  const scope = useEditorScope();
  const strings = useStrings();
  const client = useCanvasClient();
  const meta = useDocumentMeta();
  const { handle } = useDocument();
  const image = useImageSettings();
  const pages = useCollection<PageSummaryLike>("pages");
  const [running, setRunning] = useState(false);
  if (!handle) return null;
  const pageNames = pages
    ? handle.pageIds.map((id) => {
        const p = pages.find((page) => page.selfId === id);
        return p ? artboardNameOf(p) : null;
      })
    : null;
  const activePageIndex = Math.max(
    0,
    meta?.activePage ? handle.pageIds.indexOf(meta.activePage) : 0,
  );
  const plan = imageExportPlan({
    pageIds: handle.pageIds,
    pageSizesPt: handle.pageSizesPt,
    settings: image,
    activePageIndex,
    baseName: meta?.documentName,
    pageNames,
  });
  const files = plan.files;
  const sizes = new Set(files.map((f) => `${f.widthPx}x${f.heightPx}`));
  const first = files[0];
  const run = async () => {
    setRunning(true);
    const result = await runImageExport(client, {
      pageIds: handle.pageIds,
      pageSizesPt: handle.pageSizesPt,
      settings: image,
      activePageIndex,
      baseName: meta?.documentName,
      pageNames: pageNames ?? undefined,
    }).catch((err: unknown) => ({
      error: err instanceof Error ? err.message : String(err),
    }));
    reportImageExport(scope, image, result, handle.pageIds.length);
    setRunning(false);
  };
  return (
    <span data-export-next="export-images">
      <Chip
        icon="ui-export"
        primary
        testId="export-images-run"
        disabled={running || plan.refused !== undefined || files.length === 0}
        title={strings.t(M.exportImagesTitle)}
        onClick={() => void run()}
      >
        {strings.t(M.exportImages, { count: files.length })}
      </Chip>
      <span
        data-export-image-bar-plan=""
        className="pg-ui-xs pg-value"
        style={{ marginLeft: 8, whiteSpace: "nowrap" }}
      >
        {plan.refused === "range"
          ? strings.t(M.imageRangeNone)
          : first
            ? sizes.size > 1
              ? strings.t(M.imagePlanMixed, {
                  count: files.length,
                  sizes: sizes.size,
                  w: first.widthPx,
                  h: first.heightPx,
                })
              : strings.t(M.imagePlan, {
                  count: files.length,
                  w: first.widthPx,
                  h: first.heightPx,
                })
            : null}
      </span>
      {files.length > 0 && (
        <span
          data-export-image-bar-names={
            plan.refused === "names" ? "collide" : "unique"
          }
          className="pg-ui-xs"
          style={{
            marginLeft: 8,
            whiteSpace: "nowrap",
            color:
              plan.refused === "names"
                ? "var(--status-error)"
                : "var(--pg-text-secondary)",
          }}
        >
          {plan.refused === "names"
            ? strings.t(M.imageNamesCollide, { name: plan.collisions[0]! })
            : strings.t(M.imageNamesUnique)}
        </span>
      )}
    </span>
  );
}
