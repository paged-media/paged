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

// The Export PDF dialog's REVIEW (Direct Layout 13.19): what Export will
// write, repeated from the job before anything starts. The job, the
// standard, the pages, the images, tagging and comments, the file's name
// and where it goes, and what the live check says about those pages. It
// reads the form; changing a page range or a preset changes it at once,
// and the check is the one the Checks section shows, never an earlier one.

import { KitSelect } from "@paged-media/ui";
import type { Strings } from "@paged-media/strings";
import { EXPORT_PDF } from "../messages";
import type { PdfFormState } from "./options";
import { factsStyle, kickerStyle, sectionStyle } from "./styles";

/** Where the PDF goes: the browser's downloads, or a file the user
 *  chooses when Export is pressed (where the platform can ask). */
export type PdfDestination = "downloads" | "file";

export function ReviewSection({
  strings,
  form,
  job,
  span,
  fileName,
  destination,
  canChoose,
  onDestination,
  blockers,
  warnings,
  exporting,
}: {
  strings: Strings;
  form: PdfFormState;
  /** The output job's name: its preset's, or Custom. */
  job: string;
  /** The pages Export writes (0-based), or null when the range names none. */
  span: { from: number; to: number } | null;
  fileName: string;
  destination: PdfDestination;
  /** The platform can ask where a file goes. */
  canChoose: boolean;
  onDestination: (d: PdfDestination) => void;
  blockers: number;
  warnings: number;
  exporting: boolean;
}) {
  const count = span ? span.to - span.from + 1 : 0;
  const pages = !span
    ? strings.t(EXPORT_PDF.reviewPagesNone)
    : span.from === span.to
      ? strings.t(EXPORT_PDF.reviewPageOne, { page: span.from + 1 })
      : strings.t(EXPORT_PDF.reviewPages, {
          from: span.from + 1,
          to: span.to + 1,
          count,
        });
  const rows: Array<[string, string, string]> = [
    ["job", strings.t(EXPORT_PDF.reviewJob), job],
    [
      "standard",
      strings.t(EXPORT_PDF.reviewStandard),
      form.standard === "pdfx4" ? "PDF/X-4" : "PDF 1.7",
    ],
    ["pages", strings.t(EXPORT_PDF.pages), pages],
    [
      "images",
      strings.t(EXPORT_PDF.reviewImages),
      form.downsample === "off"
        ? strings.t(EXPORT_PDF.reviewImagesFull)
        : strings.t(EXPORT_PDF.reviewImagesPpi, { ppi: form.downsample }),
    ],
    [
      "tagged",
      strings.t(EXPORT_PDF.reviewTagged),
      strings.t(form.tagged ? EXPORT_PDF.reviewOn : EXPORT_PDF.reviewOff),
    ],
    [
      "comments",
      strings.t(EXPORT_PDF.reviewComments),
      strings.t(
        form.comments ? EXPORT_PDF.reviewIncluded : EXPORT_PDF.reviewExcluded,
      ),
    ],
    ["file", strings.t(EXPORT_PDF.reviewFile), fileName],
  ];
  return (
    <section data-export-step="review" style={sectionStyle}>
      <h3 style={kickerStyle}>{strings.t(EXPORT_PDF.tabReview)}</h3>
      <dl style={factsStyle}>
        {rows.map(([id, label, value]) => (
          <div key={id} data-export-review={id} style={{ display: "contents" }}>
            <dt style={{ color: "var(--pg-muted-fg)" }}>{label}</dt>
            <dd style={{ margin: 0 }}>{value}</dd>
          </div>
        ))}
        <div data-export-review="destination" style={{ display: "contents" }}>
          <dt style={{ color: "var(--pg-muted-fg)" }}>
            {strings.t(EXPORT_PDF.reviewDestination)}
          </dt>
          <dd style={{ margin: 0 }}>
            {canChoose ? (
              <KitSelect
                data-export-destination
                aria-label={strings.t(EXPORT_PDF.reviewDestination)}
                value={destination}
                disabled={exporting}
                onChange={(e) =>
                  onDestination(
                    e.target.value === "file" ? "file" : "downloads",
                  )
                }
              >
                <option value="downloads">
                  {strings.t(EXPORT_PDF.destinationDownloads)}
                </option>
                <option value="file">
                  {strings.t(EXPORT_PDF.destinationChoose)}
                </option>
              </KitSelect>
            ) : (
              strings.t(EXPORT_PDF.destinationDownloads)
            )}
          </dd>
        </div>
      </dl>
      <p
        data-export-review-check={
          blockers > 0 ? "blocked" : warnings > 0 ? "warnings" : "passed"
        }
        style={{ margin: 0, fontSize: "var(--dock-text)" }}
      >
        {blockers > 0
          ? strings.t(EXPORT_PDF.reviewBlocked, { count: blockers })
          : warnings > 0
            ? strings.t(EXPORT_PDF.reviewWarnings, { count: warnings })
            : strings.t(EXPORT_PDF.reviewPassed)}
      </p>
    </section>
  );
}
