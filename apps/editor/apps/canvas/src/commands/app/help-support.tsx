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

// Help's support rows (the Direct Layout brief's 08.10 and chapter 33):
// About Paged… shows the running versions, Copy version details copies
// them, and Report an issue… opens a report the user writes and reviews.
// Choosing a row never sends anything: the report leaves only when the
// user opens the issue form, in their browser, where they review it again
// before they submit it.

import { PROTOCOL_VERSION, ENGINE_VERSION } from "@paged-media/client";
import { color, radius } from "@paged-media/panel-kit";
import {
  createValueStore,
  ModalDialog,
  ModalDialogTitle,
  placed,
  reportOperation,
  scoped,
  scopeOf,
  useEscapeHandler,
  useOptionalPaged,
  useScoped,
  type CommandContribution,
  type EditorScope,
  type RouteContribution,
} from "@paged-media/shell";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { useState, useSyncExternalStore, type CSSProperties } from "react";

const M = defineMessages("app.helpSupport", {
  about: "About Paged…",
  aboutTitle: "About Paged",
  copyVersion: "Copy version details",
  copied: "Version details copied",
  copyFailed: "copy the version details",
  close: "Close",
  report: "Report an issue…",
  reportTitle: "Report an issue",
  reportNote:
    "Nothing is sent from here. Open the issue form takes this report to GitHub in your browser, where you review it again before you submit it.",
  summary: "Summary",
  details: "What happened, and what you expected",
  includeVersions: "Include the version details",
  copyReport: "Copy report",
  reportCopied: "Report copied",
  openForm: "Open the issue form",
  cancel: "Cancel",
});

export const ABOUT_COMMAND = "paged.help.version";
export const COPY_VERSION_COMMAND = "paged.help.copyVersion";
export const REPORT_ISSUE_COMMAND = "paged.help.reportIssue";

const ISSUE_FORM = "https://github.com/paged-media/paged/issues/new";

/** The build that runs: the editor's stamp when the build has one, the
 *  engine's package version and the wire protocol, and the browser. */
export function versionDetails(): string {
  const mode = import.meta.env.MODE as string | undefined;
  const editor =
    (import.meta.env.VITE_APP_VERSION as string | undefined) ??
    (mode ? `development build (${mode})` : "development build");
  const lines = [
    `Paged editor ${editor}`,
    `Engine ${ENGINE_VERSION}`,
    `Wire protocol ${PROTOCOL_VERSION}`,
  ];
  if (typeof navigator !== "undefined") lines.push(navigator.userAgent);
  return lines.join("\n");
}

/** The issue form's address with the report filled in: the summary as
 *  its title, the description and (when asked) the versions as its body. */
export function issueFormUrl(
  summary: string,
  details: string,
  versions: string | null,
): string {
  const body = [details.trim(), versions ? `---\n${versions}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const query = new URLSearchParams({ title: summary.trim(), body });
  return `${ISSUE_FORM}?${query.toString()}`;
}

type Dialog = "about" | "report" | null;
const OPEN = scoped("helpSupportDialog", () => createValueStore<Dialog>(null));

export function openHelpDialog(scope: EditorScope, which: Dialog): void {
  scope.get(OPEN).set(which);
}

/** Which of the two dialogs is open, if one is. */
export function openHelpDialogOf(scope: EditorScope): Dialog {
  return scope.get(OPEN).get();
}

async function copy(paged: unknown, text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    reportOperation(paged, {
      action: t(M.copyFailed),
      outcome: "success",
      title: done,
      document: "unchanged",
      prominent: true,
      source: "paged.help",
    });
  } catch (error) {
    reportOperation(paged, {
      action: t(M.copyFailed),
      outcome: "recoverable-failure",
      reason: error instanceof Error ? error.message : String(error),
      document: "unchanged",
      source: "paged.help",
    });
  }
}

export const HELP_SUPPORT_COMMANDS: CommandContribution[] = [
  {
    id: ABOUT_COMMAND,
    get title() {
      return t(M.about);
    },
    category: "Help",
    handler: (paged) => openHelpDialog(scopeOf(paged), "about"),
  },
  {
    id: COPY_VERSION_COMMAND,
    get title() {
      return t(M.copyVersion);
    },
    category: "Help",
    handler: (paged) => copy(paged, versionDetails(), t(M.copied)),
  },
  {
    id: REPORT_ISSUE_COMMAND,
    get title() {
      return t(M.report);
    },
    category: "Help",
    handler: (paged) => openHelpDialog(scopeOf(paged), "report"),
  },
];

export const HELP_SUPPORT_MENU_ITEMS: RouteContribution[] = [
  placed(REPORT_ISSUE_COMMAND),
  placed(COPY_VERSION_COMMAND),
  placed(ABOUT_COMMAND),
];

/** The About and Report dialogs, one at a time. */
export function HelpSupportDialogs() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (open === "about") return <AboutDialog close={() => store.set(null)} />;
  if (open === "report") return <ReportDialog close={() => store.set(null)} />;
  return null;
}

function useModalEscape(id: string, close: () => void) {
  // Escape closes: the modal tier of the Escape arbiter (ADR 1207).
  useEscapeHandler({
    id,
    tier: "modal",
    isActive: () => true,
    resolve: () => close(),
  });
}

function AboutDialog({ close }: { close: () => void }) {
  const strings = useStrings();
  const paged = useOptionalPaged();
  useModalEscape("paged.help.about", close);
  const details = versionDetails().split("\n");
  return (
    <ModalDialog
      onClose={close}
      dismissOnOutside
      data-help-about=""
      style={dialogStyle(360)}
    >
      <ModalDialogTitle id="help-about-title" style={titleStyle}>
        {strings.t(M.aboutTitle)}
      </ModalDialogTitle>
      <dl style={{ margin: 0, fontSize: 12, lineHeight: 1.6 }}>
        {details.map((line) => (
          <dd key={line} style={{ margin: 0 }} data-help-version-line="">
            {line}
          </dd>
        ))}
      </dl>
      <div style={footerStyle}>
        <button
          type="button"
          data-help-copy-version=""
          onClick={() => void copy(paged, versionDetails(), t(M.copied))}
          style={secondaryButton}
        >
          {strings.t(M.copyVersion)}
        </button>
        <button
          type="button"
          data-help-close=""
          onClick={close}
          style={primaryButton}
        >
          {strings.t(M.close)}
        </button>
      </div>
    </ModalDialog>
  );
}

function ReportDialog({ close }: { close: () => void }) {
  const strings = useStrings();
  const paged = useOptionalPaged();
  const [summary, setSummary] = useState("");
  const [details, setDetails] = useState("");
  const [include, setInclude] = useState(true);
  useModalEscape("paged.help.report", close);
  const versions = include ? versionDetails() : null;
  const report = [summary.trim(), details.trim(), versions ?? ""]
    .filter(Boolean)
    .join("\n\n");
  return (
    <ModalDialog onClose={close} data-help-report="" style={dialogStyle(480)}>
      <ModalDialogTitle id="help-report-title" style={titleStyle}>
        {strings.t(M.reportTitle)}
      </ModalDialogTitle>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: color.mutedFg }}>
        {strings.t(M.reportNote)}
      </p>
      <label style={labelStyle}>
        {strings.t(M.summary)}
        <input
          data-help-report-summary=""
          value={summary}
          onChange={(e) => setSummary(e.currentTarget.value)}
          style={fieldStyle}
        />
      </label>
      <label style={labelStyle}>
        {strings.t(M.details)}
        <textarea
          data-help-report-details=""
          value={details}
          rows={5}
          onChange={(e) => setDetails(e.currentTarget.value)}
          style={{ ...fieldStyle, resize: "vertical" }}
        />
      </label>
      <label style={{ ...labelStyle, flexDirection: "row", gap: 6 }}>
        <input
          type="checkbox"
          data-help-report-versions=""
          checked={include}
          onChange={(e) => setInclude(e.currentTarget.checked)}
        />
        {strings.t(M.includeVersions)}
      </label>
      {versions && (
        <pre data-help-report-preview="" style={previewStyle}>
          {versions}
        </pre>
      )}
      <div style={footerStyle}>
        <button
          type="button"
          data-help-report-cancel=""
          onClick={close}
          style={secondaryButton}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-help-report-copy=""
          disabled={report === ""}
          onClick={() => void copy(paged, report, t(M.reportCopied))}
          style={secondaryButton}
        >
          {strings.t(M.copyReport)}
        </button>
        <button
          type="button"
          data-help-report-open=""
          disabled={summary.trim() === ""}
          onClick={() => {
            window.open(
              issueFormUrl(summary, details, versions),
              "_blank",
              "noopener,noreferrer",
            );
            close();
          }}
          style={primaryButton}
        >
          {strings.t(M.openForm)} ↗
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle = (width: number): CSSProperties => ({
  width: `min(${width}px, 92vw)`,
  padding: 16,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
});

const titleStyle: CSSProperties = {
  margin: "0 0 12px",
  fontSize: 14,
  fontWeight: 600,
};

const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  marginBottom: 10,
  fontSize: 12,
};

const fieldStyle: CSSProperties = {
  font: "inherit",
  padding: "5px 8px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
};

const previewStyle: CSSProperties = {
  margin: "0 0 10px",
  padding: 8,
  maxHeight: 120,
  overflow: "auto",
  fontSize: 11,
  whiteSpace: "pre-wrap",
  borderRadius: radius.sm,
  background: color.bg,
  color: color.mutedFg,
};

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
  marginTop: 14,
};

const secondaryButton: CSSProperties = {
  padding: "6px 14px",
  borderRadius: 7,
  fontSize: 12,
  cursor: "pointer",
  border: `1px solid ${color.border}`,
  background: "transparent",
  color: color.fg,
};

const primaryButton: CSSProperties = {
  ...secondaryButton,
  background: color.primary,
  color: color.primaryFg,
};
