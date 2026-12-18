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

// Start section on page N (Direct Layout 18.15): the numbering section's
// details, opened from the page's own row so the physical page is never in
// doubt. The preview shows the folios on both sides of the break, each with
// its physical page; Start section writes `insertSection` (or
// `editSection` for a section that already starts there), one undo step.
//
// The engine stores a prefix only with "include it in folios"
// (`insertSection` sets both): without the check the prefix field is off.

import { useId, useState } from "react";

import { StatusLine } from "@paged-media/panel-kit";
import { useCanvasClient } from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import type { Mutation } from "@paged-media/client";

import { refusalOf } from "../../../commands/object/report";
import { M } from "./messages";
import type { MapPage, PageMap } from "./page-map";
import { NUMBER_STYLES, folioFor, sectionTitle } from "./sections";
import * as s from "./styles";

export function SectionForm({
  map,
  page,
  onClose,
}: {
  map: PageMap;
  page: MapPage;
  onClose: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const ids = useId();
  const existing = map.sections.find(
    (sec) => sec.id !== null && sec.start === page.position - 1,
  );
  const [style, setStyle] = useState<string>(existing?.labelStyle ?? "arabic");
  const [restart, setRestart] = useState(true);
  const [startAt, setStartAt] = useState(1);
  const [include, setInclude] = useState(
    existing ? existing.prefix !== "" : true,
  );
  const [prefix, setPrefix] = useState(existing?.prefix ?? "");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shown = include ? prefix : "";
  const first = restart ? startAt : null;
  const prev = map.pages[page.position - 2];
  const next = map.pages[page.position];
  const prevSection = prev ? sectionTitle(strings, map, prev.section) : "";
  const preview: { position: number; section: string; folio: string }[] = [];
  if (prev)
    preview.push({
      position: prev.position,
      section: prevSection,
      folio: prev.folio,
    });
  preview.push({
    position: page.position,
    section: strings.t(M.thisSection),
    folio: first === null ? page.folio : folioFor(style, first, shown),
  });
  if (next)
    preview.push({
      position: next.position,
      section: strings.t(M.thisSection),
      folio: first === null ? next.folio : folioFor(style, first + 1, shown),
    });

  const idml = NUMBER_STYLES.find((n) => n.wire === style)?.idml ?? "Arabic";
  const run = async (mutation: Mutation) => {
    setBusy(true);
    const reply = await client.mutate(mutation);
    setBusy(false);
    const refused = refusalOf(reply);
    if (refused) {
      setRefusal(strings.t(M.sectionRefused, { reason: refused }));
      return;
    }
    onClose();
  };
  const apply = () => {
    const mutation: Mutation = existing?.id
      ? {
          op: "editSection",
          args: {
            sectionId: existing.id,
            prefix: include && prefix !== "" ? prefix : null,
            numberingStyle: idml,
            startAt: first,
          },
        }
      : {
          op: "insertSection",
          args: {
            atPage: page.id as never,
            prefix: include && prefix !== "" ? prefix : null,
            numberingStyle: idml,
            startAt: first,
          },
        };
    return run(mutation);
  };

  return (
    <form
      data-section-form={page.id}
      aria-label={strings.t(M.sectionFormTitle, { folio: page.folio })}
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
      style={{ ...s.footer, borderTop: "none", padding: "4px 6px 8px 24px" }}
    >
      <div style={s.optionsGrid}>
        <label style={s.fieldLabel}>
          <span>{strings.t(M.numberFormat)}</span>
          <select
            data-section-style
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            style={s.select}
          >
            {NUMBER_STYLES.map((n) => (
              <option key={n.wire} value={n.wire}>
                {n.sample}
              </option>
            ))}
          </select>
        </label>
        <label style={s.fieldLabel}>
          <span>{strings.t(M.startAt)}</span>
          <input
            type="number"
            min={1}
            data-section-start
            disabled={!restart}
            value={startAt}
            onChange={(e) =>
              setStartAt(Math.max(1, Math.round(Number(e.target.value) || 1)))
            }
            style={s.numberInput}
          />
        </label>
        <label style={s.fieldLabel}>
          <span>{strings.t(M.sectionPrefix)}</span>
          <input
            type="text"
            data-section-prefix
            disabled={!include}
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            style={s.numberInput}
          />
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input
              type="checkbox"
              data-section-restart
              checked={restart}
              onChange={(e) => setRestart(e.target.checked)}
            />
            {strings.t(M.restartNumbering)}
          </label>
          <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input
              type="checkbox"
              data-section-include-prefix
              checked={include}
              onChange={(e) => setInclude(e.target.checked)}
            />
            {strings.t(M.includePrefix)}
          </label>
        </div>
      </div>
      <table
        data-folio-preview
        aria-labelledby={`${ids}-preview`}
        style={{ width: "100%", borderCollapse: "collapse" }}
      >
        <caption
          id={`${ids}-preview`}
          style={{ ...s.heading, textAlign: "left" }}
        >
          {strings.t(M.folioPreview)}
        </caption>
        <thead>
          <tr
            style={{
              color: "var(--pg-text-secondary, inherit)",
              textAlign: "left",
            }}
          >
            <th scope="col">{strings.t(M.previewPage)}</th>
            <th scope="col">{strings.t(M.previewSection)}</th>
            <th scope="col">{strings.t(M.previewFolio)}</th>
          </tr>
        </thead>
        <tbody>
          {preview.map((r) => (
            <tr key={r.position} data-preview-row={r.position}>
              <td className="pg-value">{r.position}</td>
              <td>{r.section}</td>
              <td className="pg-value" data-preview-folio>
                {r.folio}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={s.note}>{strings.t(M.physicalFixed)}</p>
      {refusal ? (
        <div role="alert" data-section-refusal>
          <StatusLine tone="error">{refusal}</StatusLine>
        </div>
      ) : null}
      <div style={s.footerButtons}>
        {existing?.id ? (
          <button
            type="button"
            data-section-delete
            disabled={busy}
            onClick={() =>
              void run({
                op: "deleteSection",
                args: { sectionId: existing.id! },
              })
            }
            style={s.secondaryButton}
          >
            {strings.t(M.deleteSection)}
          </button>
        ) : null}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-section-cancel
          onClick={onClose}
          style={s.secondaryButton}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="submit"
          data-section-apply
          disabled={busy}
          style={s.primaryButton}
        >
          {strings.t(existing ? M.updateSection : M.startSectionButton)}
        </button>
      </div>
    </form>
  );
}
