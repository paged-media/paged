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

// Pages → Spreads (Direct Layout 18.21): each spread as its pages side by
// side in binding order (the engine's left-to-right `pageIds`), under its
// section, titled with its folio range and its arrangement. The title
// fits the spread's actual pages, every edge of each; a page fits itself,
// or its spread with "Fit spread on navigation". Previous view goes back
// through the editor's location trail, to the exact zoom and position.
// A warning badge counts a page's missing links and selects those frames.
// Object counts are on demand. Each row's Duplicate spread copies the whole
// spread (11.12, duplicate-spread.tsx).

import { useState } from "react";

import { Checkbox } from "@paged-media/panel-kit";
import {
  Icon,
  useCanvasClient,
  useDocument,
  useSelection,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

import { DuplicateSpreadButton } from "./duplicate-spread";
import { useHighlightedMaster } from "./master-highlight";
import { M } from "./messages";
import { useMissingLinkHosts } from "./missing-links";
import type { MapSpread } from "./page-map";
import { groupBySection, sectionTitle } from "./sections";
import * as s from "./styles";
import type { PagesModuleState } from "./use-pages-module";

export function SpreadsView({ state }: { state: PagesModuleState }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { snapshots } = useDocument();
  const { setElementSelection, setElementGeometry } = useSelection();
  const { map, viewedSpread, camera } = state;
  const [fitSpread, setFitSpread] = useState(true);
  const [counts, setCounts] = useState(false);
  const missing = useMissingLinkHosts();
  const highlighted = useHighlightedMaster();

  const arrangement = (spread: MapSpread) =>
    spread.pages.length === 1
      ? strings.t(M.singlePage)
      : spread.pages.length === 2
        ? strings.t(M.facingPages)
        : strings.t(M.manyPages, { count: spread.pages.length });

  const fitWhole = (spread: MapSpread) =>
    camera.fit(
      spread.pages.map((p) => p.id),
      spread.pages.length > 1 ? "fitSpread" : "fitPage",
    );

  const selectHosts = async (pageId: string) => {
    const ids = missing?.get(pageId) ?? [];
    camera.fit([pageId], "fitPage");
    if (ids.length === 0) return;
    try {
      const applied = await client.setElementSelection(ids, "replace");
      setElementSelection(applied);
      setElementGeometry(await client.elementGeometry(applied));
    } catch {
      // A frame that vanished meanwhile: the selection stays as it was.
    }
  };

  const spreadRow = (spread: MapSpread) => {
    const viewed = viewedSpread?.id === spread.id;
    const maxH = 64;
    return (
      <div
        key={spread.id}
        data-spread-row={spread.id}
        data-viewed={viewed || undefined}
        style={{
          ...s.row(viewed),
          flexDirection: "column",
          alignItems: "stretch",
          padding: "6px 4px",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          <button
            type="button"
            data-spread-title={spread.id}
            aria-label={strings.t(M.fitSpreadOf, { range: spread.folios })}
            onClick={() => fitWhole(spread)}
            style={s.rowTitle}
          >
            <span className="pg-value">{spread.folios}</span>
            {" · "}
            {arrangement(spread)}
          </button>
          <DuplicateSpreadButton spread={spread} order={state.order} />
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            padding: "4px 0",
          }}
        >
          {spread.pages.map((page) => {
            const [w, h] = page.sizePt;
            const tileH = maxH;
            const tileW = Math.round((tileH * w) / Math.max(1, h));
            const url = snapshots.get(page.id as never);
            const hosts = missing?.get(page.id) ?? [];
            return (
              <div key={page.id} style={s.tileWrap}>
                <button
                  type="button"
                  data-spread-page={page.id}
                  aria-label={strings.t(M.goToPage, { folio: page.folio })}
                  onClick={() =>
                    fitSpread
                      ? fitWhole(spread)
                      : camera.fit([page.id], "fitPage")
                  }
                  style={s.tile(
                    tileW,
                    tileH,
                    false,
                    highlighted !== null && page.masterId === highlighted,
                  )}
                >
                  {url ? (
                    <img
                      src={url}
                      alt=""
                      style={s.tileImage}
                      draggable={false}
                    />
                  ) : null}
                </button>
                <span className="pg-value" style={s.tileFolio}>
                  {page.folio}
                </span>
                {hosts.length > 0 ? (
                  <button
                    type="button"
                    data-missing-badge={page.id}
                    aria-label={strings.t(M.missingLinks, {
                      count: hosts.length,
                    })}
                    title={strings.t(M.missingLinks, { count: hosts.length })}
                    onClick={() => void selectHosts(page.id)}
                    style={{
                      ...s.iconButton,
                      position: "absolute",
                      top: -4,
                      right: -4,
                      width: 18,
                      height: 18,
                      color: "var(--pg-warning-fg, #9a6a1c)",
                      background: "var(--pg-warning-bg, #fff4e0)",
                      borderRadius: 9,
                    }}
                  >
                    <Icon name="ui-link-missing" size={11} />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
        {counts ? (
          <span
            data-spread-objects={spread.id}
            className="pg-value"
            style={s.note}
          >
            {spread.items === null
              ? "–"
              : strings.t(M.objectsCount, { count: spread.items })}
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <div data-pages-spreads style={s.viewColumn}>
      <div style={s.controlsRow}>
        <Checkbox
          checked={fitSpread}
          onChange={setFitSpread}
          label={strings.t(M.fitOnNavigation)}
        />
        <Checkbox
          checked={counts}
          onChange={setCounts}
          label={strings.t(M.showCounts)}
        />
        <div style={s.footerButtons}>
          <button
            type="button"
            data-previous-view
            disabled={!camera.canGoBack}
            onClick={() => camera.previousView()}
            style={s.secondaryButton}
          >
            {strings.t(M.previousView)}
          </button>
        </div>
      </div>
      <div data-spreads-map style={s.scroller}>
        {groupBySection(map.spreads).map(({ section, spreads }) => (
          <section key={section} data-page-section={section} style={s.section}>
            {map.sections.length > 1 || map.sections[0]?.id ? (
              <h4 style={s.heading}>{sectionTitle(strings, map, section)}</h4>
            ) : null}
            {spreads.map(spreadRow)}
          </section>
        ))}
      </div>
    </div>
  );
}
