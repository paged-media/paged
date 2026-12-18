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
//
// The preview names a folio only where it needs no numbering: the pages
// before the break keep the names the engine gives them now, and a section
// restarted in Arabic numbers reads its prefix and its number. Roman
// numerals and letters are the engine's numbering (`paged_model::roman`,
// `paged_model::alpha`) and no engine read answers them for a section not
// yet made, so those folios show once Start section has made it.

import { useId, useState } from "react";

import { StatusLine } from "@paged-media/panel-kit";
import { useCanvasClient } from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { KitCheckbox, KitSelect, NumberInput } from "@paged-media/ui";
import type { Mutation } from "@paged-media/client";

import { refusalOf } from "../../../commands/object/report";
import { M } from "./messages";
import type { MapPage, PageMap } from "./page-map";
import { NUMBER_STYLES, sectionTitle } from "./sections";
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

  const shown = include && prefix !== "" ? prefix : null;
  const first = restart ? startAt : null;
  const idml = NUMBER_STYLES.find((n) => n.wire === style)?.idml ?? "Arabic";
  const sectionId = existing?.id ?? null;
  const draft = sectionWrite(sectionId, page.id, shown, idml, first);
  // The folio of the break's `offset`-th page (0 = this page), where it
  // needs no numbering; null where only the engine can number it.
  const known = (offset: number): string | null =>
    first !== null && style === "arabic"
      ? `${shown ?? ""}${first + offset}`
      : null;
  const gated = known(0) === null;

  const prev = map.pages[page.position - 2];
  const next = map.pages[page.position];
  const startsAt = (p: MapPage) =>
    map.sections.some((sec) => sec.start === p.position - 1);
  const preview: { position: number; section: string; folio: string }[] = [];
  if (prev)
    preview.push({
      position: prev.position,
      section: sectionTitle(strings, map, prev.section),
      folio: prev.folio,
    });
  preview.push({
    position: page.position,
    section: strings.t(M.thisSection),
    folio: known(0) ?? "—",
  });
  if (next)
    preview.push({
      position: next.position,
      // The page after may start a section of its own: it keeps it.
      section: startsAt(next)
        ? sectionTitle(strings, map, next.section)
        : strings.t(M.thisSection),
      folio: startsAt(next) ? next.folio : (known(1) ?? "—"),
    });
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
  const apply = () => run(draft);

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
          <KitSelect
            data-section-style
            value={style}
            onChange={(e) => setStyle(e.target.value)}
          >
            {NUMBER_STYLES.map((n) => (
              <option key={n.wire} value={n.wire}>
                {n.sample}
              </option>
            ))}
          </KitSelect>
        </label>
        <label style={s.fieldLabel}>
          <span>{strings.t(M.startAt)}</span>
          <NumberInput
            value={startAt}
            min={1}
            precision={0}
            disabled={!restart}
            inputAttributes={{ "data-section-start": "" }}
            onChange={(v) => setStartAt(Math.max(1, Math.round(v)))}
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
          <KitCheckbox
            data-section-restart
            checked={restart}
            onChange={(e) => setRestart(e.target.checked)}
          >
            {strings.t(M.restartNumbering)}
          </KitCheckbox>
          <KitCheckbox
            data-section-include-prefix
            checked={include}
            onChange={(e) => setInclude(e.target.checked)}
          >
            {strings.t(M.includePrefix)}
          </KitCheckbox>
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
      {gated ? (
        <p role="status" data-preview-gated style={s.note}>
          {strings.t(M.previewGated)}
        </p>
      ) : null}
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

/** The write Start section makes: a new section at the page, or an edit of
 *  the one that already starts there. */
function sectionWrite(
  sectionId: string | null,
  pageId: string,
  prefix: string | null,
  numberingStyle: string,
  startAt: number | null,
): Mutation {
  return sectionId
    ? {
        op: "editSection",
        args: { sectionId, prefix, numberingStyle, startAt },
      }
    : {
        op: "insertSection",
        args: { atPage: pageId as never, prefix, numberingStyle, startAt },
      };
}
