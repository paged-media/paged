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

// Export settings for the PDF target (the brief's 21.04, "Output job →
// Options"): the output job's PDF form itself — preset, standard, intent,
// pages, marks, contents, images — with the export's check and the file's
// preview, the same body the Export PDF dialog shows (`PdfJobSettings`),
// so the dialog and this panel edit one job. Below it, what the download
// will be and Review PDF, which opens the dialog on the job to export it.

import {
  CockpitBtn,
  Icon,
  notifyExportPdfDialog,
  fixCommandOf,
  operationFeedbackOf,
  PdfJobSettings,
  useEditorScope,
  usePdfJobForm,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.exportSettings", {
  download: "{file} · {pages}",
  blocked:
    "{count, plural, one {# issue blocks the export} other {# issues block the export}}",
  warnings:
    "{count, plural, one {# warning to review} other {# warnings to review}}",
  ready: "Ready to export",
  review: "Review PDF",
});

export function PdfSettingsBody({ loaded }: { loaded: boolean }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const job = usePdfJobForm();
  const fact = (id: string) => job.facts.find((f) => f.id === id)?.value ?? "";
  return (
    <div data-export-pdf-settings style={{ padding: "0 12px 12px" }}>
      <div className="flex flex-col gap-4">
        <PdfJobSettings
          strings={strings}
          job={job}
          exporting={false}
          onFix={(check) => {
            if (!check.fix) return;
            const fix = fixCommandOf(check.fix);
            operationFeedbackOf(scope).runAction({
              label: check.fix.label,
              command: fix.command,
              args: fix.args,
            });
          }}
        />
      </div>
      <div
        data-export-download
        className="pg-ui-xs pg-value"
        style={{ marginTop: 10 }}
      >
        {strings.t(M.download, {
          file: `${job.doc.documentName || "document"}.pdf`,
          pages: fact("pages"),
        })}
      </div>
      <div data-export-summary className="pg-ui-xs" style={{ marginTop: 2 }}>
        {job.blockers > 0
          ? strings.t(M.blocked, { count: job.blockers })
          : job.warnings > 0
            ? strings.t(M.warnings, { count: job.warnings })
            : strings.t(M.ready)}
      </div>
      <div style={{ paddingTop: 12 }}>
        <CockpitBtn
          full
          primary
          disabled={!loaded}
          testId="export-inspector-run"
          onClick={() => notifyExportPdfDialog(scope, "open")}
        >
          <Icon name="ui-export" size={15} /> {strings.t(M.review)}
        </CockpitBtn>
      </div>
    </div>
  );
}
