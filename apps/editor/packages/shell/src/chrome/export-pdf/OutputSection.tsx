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

// Step 1 of the Export PDF dialog, OUTPUT: a preset, the standard, the
// output intent, colour, the pages, bleed, marks, what to include and image
// downsampling.

import type { ReactNode } from "react";
import { Segment } from "@paged-media/panel-kit";
import type { Strings } from "@paged-media/strings";
import { KitCheckbox, KitSelect } from "@paged-media/ui";
import { Input } from "../../components/ui/input";
import {
  outputIntentLabel,
  workingProfileLabel,
  type PrintOutputFacts,
} from "../../lib/print-output";
import { EXPORT_PDF } from "../messages";
import type { PdfFormState, SetPdfField } from "./options";
import { Row } from "./Row";
import {
  kickerStyle,
  sectionStyle,
  segmentGroupStyle,
  segmentStyle,
} from "./styles";

export function OutputSection({
  strings,
  form,
  set,
  exporting,
  pageCount,
  print,
  profiles,
  presetRows,
}: {
  strings: Strings;
  form: PdfFormState;
  set: SetPdfField;
  exporting: boolean;
  pageCount: number;
  print: PrintOutputFacts;
  /** The registered profile names: the X-4 output-intent choices. */
  profiles: readonly string[];
  /** The preset rows (`PresetRows`), first in the step. */
  presetRows: ReactNode;
}) {
  return (
    <section data-export-step="output" style={sectionStyle}>
      <h3 style={kickerStyle}>{strings.t(EXPORT_PDF.stepOutput)}</h3>
      {presetRows}
      <Row label={strings.t(EXPORT_PDF.conformance)}>
        <KitSelect
          data-export-standard
          aria-label={strings.t(EXPORT_PDF.conformance)}
          value={form.standard}
          disabled={exporting}
          onChange={(e) =>
            set("standard", e.target.value as PdfFormState["standard"])
          }
        >
          <option value="pdfx4">PDF/X-4</option>
          <option value="pdf17">PDF 1.7</option>
        </KitSelect>
      </Row>
      <Row label={strings.t(EXPORT_PDF.outputIntent)}>
        <KitSelect
          data-export-profile
          aria-label={strings.t(EXPORT_PDF.outputIntent)}
          value={form.outputIntentProfile}
          disabled={exporting}
          onChange={(e) => set("outputIntentProfile", e.target.value)}
        >
          <option value="">
            {print.documentIntent !== null
              ? strings.t(EXPORT_PDF.documentIntent, {
                  profile: outputIntentLabel(print),
                })
              : print.profileName
                ? strings.t(EXPORT_PDF.workingSpaceNamed, {
                    profile: workingProfileLabel(print),
                  })
                : strings.t(EXPORT_PDF.workingSpace)}
          </option>
          {profiles.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </KitSelect>
      </Row>
      <Row label={strings.t(EXPORT_PDF.color)}>
        <KitSelect
          data-export-policy
          aria-label={strings.t(EXPORT_PDF.color)}
          value={form.colorPolicy}
          disabled={exporting}
          onChange={(e) =>
            set("colorPolicy", e.target.value as PdfFormState["colorPolicy"])
          }
        >
          <option value="preserveNumbers">
            {strings.t(EXPORT_PDF.preserveNumbers)}
          </option>
          <option value="convertToDestination">
            {strings.t(EXPORT_PDF.convertToDestination)}
          </option>
        </KitSelect>
      </Row>
      <Row label={strings.t(EXPORT_PDF.pages)}>
        <div
          role="group"
          aria-label={strings.t(EXPORT_PDF.pages)}
          data-export-page-scope
          style={segmentGroupStyle}
        >
          {(
            [
              ["all", strings.t(EXPORT_PDF.allPages, { count: pageCount })],
              ["current", strings.t(EXPORT_PDF.currentPage)],
              ["range", strings.t(EXPORT_PDF.range)],
            ] as const
          ).map(([value, label], i) => (
            <Segment
              key={value}
              pressed={form.pageScope === value}
              disabled={exporting}
              data-export-page-scope-option={value}
              onClick={() => set("pageScope", value)}
              style={segmentStyle(form.pageScope === value, i < 2)}
            >
              {label}
            </Segment>
          ))}
        </div>
      </Row>
      {form.pageScope === "range" && (
        <Row label="">
          <Input
            data-export-page-from
            aria-label={strings.t(EXPORT_PDF.fromPage)}
            className="h-[30px]"
            style={{ width: 64 }}
            inputMode="numeric"
            value={form.pageFrom}
            disabled={exporting}
            onChange={(e) => set("pageFrom", e.target.value)}
          />
          <span>–</span>
          <Input
            data-export-page-to
            aria-label={strings.t(EXPORT_PDF.toPage)}
            className="h-[30px]"
            style={{ width: 64 }}
            inputMode="numeric"
            value={form.pageTo}
            disabled={exporting}
            onChange={(e) => set("pageTo", e.target.value)}
          />
        </Row>
      )}
      <Row label={strings.t(EXPORT_PDF.bleed)}>
        <KitCheckbox
          data-export-document-bleed
          checked={form.useDocumentBleed}
          disabled={exporting}
          onChange={(e) => set("useDocumentBleed", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.documentBleed)}
        </KitCheckbox>
        {!form.useDocumentBleed && (
          <>
            <Input
              data-export-bleed
              aria-label={strings.t(EXPORT_PDF.bleed)}
              className="h-[30px]"
              style={{ width: 64 }}
              inputMode="decimal"
              value={form.bleedPt}
              disabled={exporting}
              onChange={(e) => set("bleedPt", e.target.value)}
            />
            <span style={{ color: "var(--pg-text-secondary)" }}>
              {strings.t(EXPORT_PDF.ptAllSides)}
            </span>
          </>
        )}
      </Row>
      <Row label={strings.t(EXPORT_PDF.marks)}>
        <KitCheckbox
          checked={form.cropMarks}
          disabled={exporting}
          onChange={(e) => set("cropMarks", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.cropMarks)}
        </KitCheckbox>
        <KitCheckbox
          checked={form.registrationMarks}
          disabled={exporting}
          onChange={(e) => set("registrationMarks", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.registrationMarks)}
        </KitCheckbox>
        <KitCheckbox
          checked={form.colorBars}
          disabled={exporting}
          onChange={(e) => set("colorBars", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.colorBars)}
        </KitCheckbox>
      </Row>
      <Row label={strings.t(EXPORT_PDF.include)}>
        <KitCheckbox
          checked={form.bookmarks}
          disabled={exporting}
          onChange={(e) => set("bookmarks", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.bookmarks)}
        </KitCheckbox>
        <KitCheckbox
          data-export-heading-outline
          checked={form.headingOutline}
          disabled={exporting}
          onChange={(e) => set("headingOutline", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.headingOutline)}
        </KitCheckbox>
        <KitCheckbox
          checked={form.tagged}
          disabled={exporting}
          onChange={(e) => set("tagged", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.tagged)}
        </KitCheckbox>
        <KitCheckbox
          data-export-articles-reading-order
          checked={form.tagged && form.articlesReadingOrder}
          disabled={exporting || !form.tagged}
          onChange={(e) => set("articlesReadingOrder", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.articlesReadingOrder)}
        </KitCheckbox>
        <KitCheckbox
          data-export-comments
          checked={form.comments}
          disabled={exporting}
          onChange={(e) => set("comments", e.target.checked)}
        >
          {strings.t(EXPORT_PDF.comments)}
        </KitCheckbox>
      </Row>
      <Row label={strings.t(EXPORT_PDF.downsample)}>
        <KitSelect
          data-export-downsample
          aria-label={strings.t(EXPORT_PDF.downsample)}
          value={form.downsample}
          disabled={exporting}
          onChange={(e) =>
            set("downsample", e.target.value as PdfFormState["downsample"])
          }
        >
          <option value="off">{strings.t(EXPORT_PDF.downsampleOff)}</option>
          <option value="300">
            {strings.t(EXPORT_PDF.downsampleTo, { ppi: 300 })}
          </option>
          <option value="150">
            {strings.t(EXPORT_PDF.downsampleTo, { ppi: 150 })}
          </option>
        </KitSelect>
      </Row>
    </section>
  );
}
