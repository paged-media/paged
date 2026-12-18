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

// Help's About and Report dialogs (`help-support.tsx` holds their commands
// and opens them): loaded the first time one opens.

import { Checkbox, color, FieldTextarea, radius } from "@paged-media/panel-kit";
import {
  ModalDialog,
  ModalDialogTitle,
  useEscapeHandler,
  useOptionalPaged,
} from "@paged-media/shell";
import { t, useStrings } from "@paged-media/strings";
import { useState, type CSSProperties } from "react";

import { copy, issueFormUrl, M, versionDetails } from "./help-support";

function useModalEscape(id: string, close: () => void) {
  // Escape closes: the modal tier of the Escape arbiter (ADR 1207).
  useEscapeHandler({
    id,
    tier: "modal",
    isActive: () => true,
    resolve: () => close(),
  });
}

export function AboutDialog({ close }: { close: () => void }) {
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

export function ReportDialog({ close }: { close: () => void }) {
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
        <FieldTextarea
          data-help-report-details=""
          value={details}
          rows={5}
          onChange={(e) => setDetails(e.currentTarget.value)}
          style={{ ...fieldStyle, resize: "vertical" }}
        />
      </label>
      <div data-help-report-versions="">
        <Checkbox
          checked={include}
          onChange={setInclude}
          label={strings.t(M.includeVersions)}
        />
      </div>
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
