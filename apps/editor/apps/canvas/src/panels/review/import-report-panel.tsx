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

// The compatibility report (editor ADR 1222; UXI-FIL-002; the UX
// strategy's §6.4; the brief's 22.04, "Check → Import"): what every import
// and export of this session could not carry, from the engine's one loss
// report (engine ADR 1097) wherever it came from — the engine's IDML reader
// and writer, a bundle's importer (PowerPoint, Word, PDF vectors,
// Photoshop) or the editor's own SVG import.
//
// The document's own import leads, dated, with the links and fonts it did
// not find (`import-report/document-import.tsx`). A report the person
// cleared says so, from the document, after a reopen too. With nothing to
// report the panel says there is no report: it never claims that nothing
// was lost without a dated check behind it.

import { useState } from "react";

import {
  useDocumentMeta,
  keepsKindFiles,
  useEditorScope,
  usePaged,
  useRegistries,
} from "@paged-media/shell";
import { font, space } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  roundTripRisk,
  sortLosses,
  summaryLine,
  type CompatReport,
} from "./compatibility-report";
import {
  clearCompatReport,
  DOCUMENT_IMPORT_REPORT,
  useCompatReports,
} from "./compatibility-report-store";
import { importRecordOfMeta } from "./import-record";
import {
  ClearedImportCard,
  DocumentImportCard,
} from "./import-report/document-import";
import {
  card,
  kicker,
  linkButton,
  LossRow,
  mutedStyle,
} from "./import-report/loss-row";
import { revealItems, revealPage } from "../../issues/reveal-targets";

const M = defineMessages("app.importReportPanel", {
  title: "Compatibility report",
  noReport:
    "No report. When a file in another format is opened, or a format is exported, what it could not carry is listed here with where it was.",
  import: "Import",
  export: "Export",
  roundTrip: "Round trip",
  showMade: "Show what was imported",
  notFound: "No longer in the document.",
  clear: "Clear",
});

export function ImportReportPanel() {
  const strings = useStrings();
  const reports = useCompatReports();
  const meta = useDocumentMeta();
  const record = importRecordOfMeta(meta);
  const own = reports.find((r) => r.id === DOCUMENT_IMPORT_REPORT) ?? null;
  const others = reports.filter((r) => r.id !== DOCUMENT_IMPORT_REPORT);
  // The document's import: its report while it stands; once cleared, what
  // the document keeps of it (a newer import is a report of its own).
  const cleared =
    record?.clearedAt !== undefined &&
    (own === null || own.at === record.importedAt)
      ? record
      : null;
  const empty = own === null && cleared === null && others.length === 0;
  return (
    <div
      data-import-report-panel
      style={{
        padding: space[3],
        font: `var(--dock-text) ${font.sans}`,
        color: "var(--pg-fg)",
        display: "flex",
        flexDirection: "column",
        gap: space[3],
      }}
    >
      <h2 className="sr-only">{strings.t(M.title)}</h2>
      {empty && (
        <p data-import-report-empty style={{ ...mutedStyle, margin: 0 }}>
          {strings.t(M.noReport)}
        </p>
      )}
      {cleared ? (
        <ClearedImportCard record={cleared} />
      ) : (
        own && <DocumentImportCard report={own} />
      )}
      {others.map((r) => (
        <ReportCard key={r.id} report={r} />
      ))}
    </div>
  );
}

function ReportCard({ report }: { report: CompatReport }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = usePaged();
  const registries = useRegistries();
  const [missing, setMissing] = useState(false);
  // An application opens its own files (editor ADR 1267).
  const opened = report.direction === "import" && keepsKindFiles(scope);
  const t = (key: string, params?: Readonly<Record<string, string | number>>) =>
    strings.t(key, params);
  const reveal = (ids: readonly string[]) => {
    void revealItems(
      paged,
      { invoke: (id, p) => registries.commands.invoke(id, p) },
      ids,
    ).then((n) => setMissing(n === 0));
  };
  return (
    <section
      data-import-report
      data-import-report-id={report.id}
      data-direction={report.direction}
      data-format={report.format}
      style={card}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: space[2] }}>
        <span style={kicker}>
          {opened
            ? ""
            : `${strings.t(report.direction === "import" ? M.import : M.export)} · `}
          {report.format.toUpperCase()}
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-import-report-clear
          onClick={() => clearCompatReport(scope, report.id)}
          style={linkButton}
        >
          {strings.t(M.clear)}
        </button>
      </div>
      <div data-import-report-summary style={{ fontWeight: 600 }}>
        {summaryLine(report, t, opened)}
      </div>
      <p data-import-report-risk style={{ ...mutedStyle, margin: 0 }}>
        <strong style={{ color: "var(--pg-fg)" }}>
          {strings.t(M.roundTrip)}:
        </strong>{" "}
        {roundTripRisk(report.format, t)}
      </p>
      {report.made && report.made.length > 0 && (
        <button
          type="button"
          data-import-report-made
          onClick={() => reveal(report.made!)}
          style={linkButton}
        >
          {strings.t(M.showMade)}
        </button>
      )}
      {missing && (
        <p data-import-report-missing style={{ ...mutedStyle, margin: 0 }}>
          {strings.t(M.notFound)}
        </p>
      )}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {sortLosses(report.losses).map((entry, i) => (
          <LossRow
            key={`${entry.code}:${i}`}
            entry={entry}
            format={report.format}
            onPage={(n) => void revealPage(paged, n)}
            onItems={reveal}
          />
        ))}
      </ul>
    </section>
  );
}
