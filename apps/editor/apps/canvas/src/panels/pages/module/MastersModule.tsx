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

// Pages → Masters (Direct Layout 18.13, 18.12): the document's masters
// with their usage ("Used on 12 of 96 pages"). Selecting a master marks
// the pages that use it in the page map (Thumbnails, List, Spreads). Its
// Apply section keeps the current usage apart from the range proposed,
// lists by page what the master will not be applied to and why, and
// applies the rest in one undo step; local overrides stay (the engine
// keeps a page's own copies when its master changes). Its Definition is
// `MasterDetails`.

import { useState } from "react";

import { LoadFailed, StatusLine } from "@paged-media/panel-kit";
import {
  useCanvasClient,
  useDocument,
  useEditorScope,
  usePageSelection,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import type { Mutation } from "@paged-media/client";

import {
  CoreCommandButton,
  newMasterPrefill,
} from "../../../commands/core-command-dialog";
import { refusalOf } from "../../../commands/object/report";
import { MasterDetails } from "./MasterDetails";
import { setHighlightedMaster, useHighlightedMaster } from "./master-highlight";
import { MM } from "./messages";
import {
  bareMasterId,
  folioRange,
  masterText,
  pagesNamed,
  usePageMap,
  type MapMaster,
  type MapPage,
  type PageMap,
} from "./page-map";
import * as s from "./styles";

export function MastersModule({ details = false }: { details?: boolean }) {
  const strings = useStrings();
  const { handle } = useDocument();
  const scope = useEditorScope();
  const { map, error, retry } = usePageMap();
  const highlighted = useHighlightedMaster();
  const pageSize = handle?.pageSizesPt[0] ?? null;

  if (error && !map)
    return (
      <LoadFailed
        message={strings.t(MM.loadFailed)}
        detail={error}
        onRetry={retry}
      />
    );
  if (!map) return null;
  const chosen =
    (highlighted ? map.master.get(highlighted) : undefined) ??
    (details ? map.masters[0] : undefined);
  return (
    <div data-masters-module style={s.root}>
      <div style={{ ...s.footerButtons, padding: "8px 8px 4px" }}>
        <CoreCommandButton
          op="createMaster"
          label={strings.t(MM.newMaster)}
          testId="master-new"
          prefill={newMasterPrefill(pageSize)}
        />
      </div>
      <div style={{ ...s.scroller, flex: "0 1 auto", maxHeight: "40%" }}>
        {map.masters.length === 0 ? (
          <p style={s.empty}>{strings.t(MM.noMasters)}</p>
        ) : (
          map.masters.map((m) => {
            const id = bareMasterId(m.id)!;
            const selected = chosen ? bareMasterId(chosen.id) === id : false;
            const [w, h] = m.sizesPt[0] ?? [0, 0];
            return (
              <button
                key={m.id}
                type="button"
                data-master-row={m.id}
                aria-pressed={selected}
                aria-label={strings.t(MM.showUses, { master: masterText(m) })}
                onClick={() =>
                  setHighlightedMaster(scope, selected ? null : id)
                }
                style={{
                  ...s.row(selected),
                  width: "100%",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                <span style={{ ...s.rowTitle, cursor: "inherit" }}>
                  {masterText(m)}
                </span>
                <span
                  className="pg-value"
                  data-master-usage={m.id}
                  style={s.rowTrail}
                >
                  {m.usedOn.length > 0
                    ? strings.t(MM.usedOn, {
                        used: m.usedOn.length,
                        total: map.pages.length,
                      })
                    : strings.t(MM.unused)}
                </span>
                <span className="pg-value" style={s.rowTrail}>
                  {strings.t(MM.sizePt, { w: Math.round(w), h: Math.round(h) })}
                </span>
              </button>
            );
          })
        )}
      </div>
      {chosen ? (
        <div
          style={{
            ...s.scroller,
            borderTop: "1px solid var(--pg-group-perimeter, #e3e3e3)",
          }}
        >
          <ApplyMaster key={chosen.id} map={map} master={chosen} />
          <MasterDetails key={`d:${chosen.id}`} map={map} master={chosen} />
        </div>
      ) : null}
    </div>
  );
}

/** Why `master` is not applied to `page` by default; null: it is. */
export function applyException(
  map: PageMap,
  page: MapPage,
  master: MapMaster,
): "already" | "single" | "size" | null {
  if (page.masterId === bareMasterId(master.id)) return "already";
  const spread = map.spreads.find((sp) =>
    sp.pages.some((p) => p.id === page.id),
  );
  if (master.pageIds.length > 1 && spread && spread.pages.length === 1)
    return "single";
  const fits = master.sizesPt.some(
    ([w, h]) =>
      Math.abs(w - page.sizePt[0]) < 0.5 && Math.abs(h - page.sizePt[1]) < 0.5,
  );
  if (master.sizesPt.length > 0 && !fits) return "size";
  return null;
}

function ApplyMaster({ map, master }: { map: PageMap; master: MapMaster }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const picked = usePageSelection();
  const [range, setRange] = useState(() => folioRange(picked, map));
  const [forced, setForced] = useState<ReadonlySet<string>>(new Set());
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = masterText(master);
  const named = range.trim() === "" ? [] : pagesNamed(range, map);
  const proposed = (named ?? []).map((id) => map.page.get(id)!).filter(Boolean);
  const exceptions = proposed
    .map((p) => ({ page: p, why: applyException(map, p, master) }))
    .filter((e) => e.why !== null);
  const scope = proposed.filter(
    (p) => applyException(map, p, master) === null || forced.has(p.id),
  );
  const kept = scope.filter((p) => p.overrides > 0);
  const keptCount = kept.reduce((n, p) => n + p.overrides, 0);
  const currentOf = (p: MapPage) => {
    const m = p.masterId ? map.master.get(p.masterId) : undefined;
    return m ? masterText(m) : strings.t(MM.none);
  };

  const apply = async () => {
    if (scope.length === 0) return;
    setBusy(true);
    const ops: Mutation[] = scope.map((p) => ({
      op: "applyMasterToPage",
      args: { page: p.id as never, master: master.id },
    }));
    const reply = await client.mutate(
      ops.length === 1 ? ops[0]! : { op: "batch", args: { ops } },
    );
    setBusy(false);
    const refused = refusalOf(reply);
    setRefusal(
      refused ? strings.t(MM.applyRefused, { reason: refused }) : null,
    );
    if (!refused) setForced(new Set());
  };

  return (
    <section data-master-apply={master.id} style={{ padding: "4px 2px" }}>
      <h4 style={s.heading}>{strings.t(MM.applyTitle, { master: name })}</h4>
      <p style={s.note}>
        <span>{strings.t(MM.currentUse)}: </span>
        <span className="pg-value" data-master-current-use>
          {master.usedOn.length > 0
            ? folioRange(master.usedOn, map)
            : strings.t(MM.currentUseNone, { master: name })}
        </span>
      </p>
      <label style={s.fieldLabel}>
        <span>{strings.t(MM.proposed)}</span>
        <input
          type="text"
          data-apply-range
          value={range}
          placeholder={strings.t(MM.proposedHint)}
          onChange={(e) => {
            setRange(e.target.value);
            setForced(new Set());
          }}
          style={s.numberInput}
        />
      </label>
      <div style={{ ...s.footerButtons, marginTop: 4 }}>
        <button
          type="button"
          data-apply-use-selected
          disabled={picked.length === 0}
          onClick={() => setRange(folioRange(picked, map))}
          style={s.secondaryButton}
        >
          {strings.t(MM.useSelected)}
        </button>
      </div>
      {named === null ? (
        <p role="alert" style={s.note}>
          {strings.t(MM.rangeUnknown, { range: range.trim() })}
        </p>
      ) : null}
      {exceptions.length > 0 ? (
        <div data-apply-exceptions>
          <h5 style={s.heading}>{strings.t(MM.exceptions)}</h5>
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {exceptions.map(({ page, why }) => (
              <li key={page.id} data-apply-exception={page.id} data-why={why}>
                <span>
                  {why === "already"
                    ? strings.t(MM.exceptionAlready, {
                        folio: page.folio,
                        master: name,
                      })
                    : why === "single"
                      ? strings.t(MM.exceptionSingle, {
                          folio: page.folio,
                          master: name,
                          current: currentOf(page),
                        })
                      : strings.t(MM.exceptionSize, {
                          folio: page.folio,
                          master: name,
                          current: currentOf(page),
                          w: Math.round(page.sizePt[0]),
                          h: Math.round(page.sizePt[1]),
                        })}
                </span>
                {why !== "already" ? (
                  <label
                    style={{ display: "flex", gap: 4, alignItems: "center" }}
                  >
                    <input
                      type="checkbox"
                      data-apply-include={page.id}
                      checked={forced.has(page.id)}
                      onChange={(e) => {
                        const next = new Set(forced);
                        if (e.target.checked) next.add(page.id);
                        else next.delete(page.id);
                        setForced(next);
                      }}
                    />
                    {strings.t(MM.includeAnyway, { folio: page.folio })}
                  </label>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <fieldset style={{ border: "none", padding: 0, margin: "6px 0" }}>
        <legend style={s.heading}>{strings.t(MM.overridePolicy)}</legend>
        <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <input
            type="radio"
            name={`policy-${master.id}`}
            checked
            readOnly
            data-policy="keep"
          />
          {strings.t(MM.keepOverrides)}
        </label>
        <label
          style={{
            display: "flex",
            gap: 4,
            alignItems: "center",
            opacity: 0.6,
          }}
          title={strings.t(MM.dropOverridesGate)}
        >
          <input
            type="radio"
            name={`policy-${master.id}`}
            disabled
            data-policy="remove"
            aria-describedby={`policy-gate-${master.id}`}
          />
          {strings.t(MM.dropOverrides)}
        </label>
        <p id={`policy-gate-${master.id}`} style={s.note}>
          {strings.t(MM.dropOverridesGate)}
        </p>
      </fieldset>
      {keptCount > 0 ? (
        <p data-apply-overrides-kept style={s.note}>
          {strings.t(MM.overridesKept, {
            count: keptCount,
            pages: folioRange(
              kept.map((p) => p.id),
              map,
            ),
          })}
        </p>
      ) : null}
      {refusal ? (
        <div role="alert">
          <StatusLine tone="error">{refusal}</StatusLine>
        </div>
      ) : null}
      <div style={s.footerButtons}>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-apply-master={master.id}
          disabled={busy || scope.length === 0}
          onClick={() => void apply()}
          style={s.primaryButton}
        >
          {strings.t(MM.applyTo, { count: scope.length })}
        </button>
      </div>
    </section>
  );
}
