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

// The Page inspector: the size, margins, columns and bleed of the page on
// screen.

import {
  formatLength,
  formatLengthPair,
  useDocumentUnit,
} from "@paged-media/ui";
import {
  CockpitBtn,
  CockpitRow,
  CockpitSection,
  CockpitValue,
  useCollection,
  useCurrentPage,
  useDocument,
  useRegistries,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { M } from "./properties-messages";

/** A page's geometry as the pages collection reports it. */
interface PageGeometry {
  marginTopPt?: number;
  marginLeftPt?: number;
  marginBottomPt?: number;
  marginRightPt?: number;
  columnCount?: number;
  columnGutterPt?: number;
  bleedTopPt?: number;
  bleedLeftPt?: number;
  bleedBottomPt?: number;
  bleedRightPt?: number;
}

/** Four sides as InDesign's fields list them: top, left, bottom, right;
 *  one value when all four agree. */
function formatSides(
  sides: readonly (number | undefined)[],
  unit: Parameters<typeof formatLength>[1],
): string {
  const v = sides.map((s) => s ?? 0);
  return v.every((x) => x === v[0])
    ? formatLength(v[0]!, unit)
    : v.map((x) => formatLength(x, unit)).join(" · ");
}

/** Page geometry summary (kit PageInspector). REAL: size from the
 *  document handle; margins, columns and bleed from the pages
 *  collection, which carries them (PN-23: the seam that said they waited
 *  for engine accessors outlived its gap). Section/status await
 *  collaboration. */
export function PageSummary() {
  const strings = useStrings();
  const { commands } = useRegistries();
  const { handle } = useDocument();
  const at = Math.max(0, useCurrentPage().index);
  const size = handle?.pageSizesPt[at];
  const unit = useDocumentUnit();
  const page = useCollection<PageGeometry>("pages")?.[at] ?? null;
  if (!handle) return null;
  return (
    <CockpitSection title={strings.t(M.geometry)}>
      <CockpitRow label={strings.t(M.pages)}>
        <CockpitValue>{handle.pageCount}</CockpitValue>
      </CockpitRow>
      <CockpitRow label={strings.t(M.size)}>
        <CockpitValue>
          {size ? formatLengthPair(size[0], size[1], unit) : "—"}
        </CockpitValue>
      </CockpitRow>
      <CockpitRow label={strings.t(M.margins)}>
        <CockpitValue>
          {page
            ? formatSides(
                [
                  page.marginTopPt,
                  page.marginLeftPt,
                  page.marginBottomPt,
                  page.marginRightPt,
                ],
                unit,
              )
            : "—"}
        </CockpitValue>
      </CockpitRow>
      <CockpitRow label={strings.t(M.columns)}>
        <CockpitValue>
          {page
            ? strings.t(M.columnsValue, {
                count: page.columnCount ?? 1,
                gutter: formatLength(page.columnGutterPt ?? 0, unit),
              })
            : "—"}
        </CockpitValue>
      </CockpitRow>
      <CockpitRow label={strings.t(M.bleed)}>
        <CockpitValue>
          {page
            ? formatSides(
                [
                  page.bleedTopPt,
                  page.bleedLeftPt,
                  page.bleedBottomPt,
                  page.bleedRightPt,
                ],
                unit,
              )
            : "—"}
        </CockpitValue>
      </CockpitRow>
      <CockpitBtn
        sm
        testId="properties-page-setup"
        onClick={() =>
          void commands
            .invoke("paged.panel.show.paged.document-setup")
            .catch(() => {})
        }
      >
        {strings.t(M.pageSetup)}
      </CockpitBtn>
    </CockpitSection>
  );
}
