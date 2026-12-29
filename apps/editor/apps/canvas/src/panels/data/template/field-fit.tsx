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

// A field's fit, place by place, and the remedies its author approves (the
// brief's 14.05; engine ADR 1399). A name set on the front and the back of
// a card is checked on each: the row says where it fits and where it does
// not, Show on card selects the place that does not and fits it in the
// window, and each remedy the author approved for it is one button. The
// value stays whole: nothing here shortens what the customer typed.

import { useState, type ReactElement } from "react";

import type { ElementId, TemplateFieldSummary } from "@paged-media/client";
import { StatusLine, refusalText, space } from "@paged-media/panel-kit";
import {
  touchTargetStyle,
  useCanvasClient,
  useRegistries,
  useSelection,
  useTouchSized,
} from "@paged-media/shell";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import {
  fieldFits,
  hasSeveralTargets,
  placeName,
  remediesFor,
  targetsOf,
  unfitTargets,
  type FieldTarget,
  type Remedy,
} from "./fit";

export const FIT = defineMessages("templateFit", {
  notInFull: "Your {field} won’t print in full on the {place}.",
  notInFullHere: "Your {field} won’t print in full here.",
  fits: "Fits",
  tooWide: "Too wide",
  tooManyLines:
    "{count, plural, one {Takes # line too many} other {Takes # lines too many}}",
  zoomOut: "Zoomed past what the template allows",
  showOnCard: "Show on card",
  showWhere: "Show the {place} on the card",
  approved: "Approved alternatives",
  takeLines:
    "{lines, plural, one {Use one line on the {place}} other {Use # lines on the {place}}}",
  takeLinesHere:
    "{lines, plural, one {Use one line here} other {Use # lines here}}",
  keepsAll: "Keeps every letter and the font size.",
  inForce:
    "{lines, plural, one {One line on the {place}} other {# lines on the {place}}}",
  takeBack: "Undo",
  othersKeep:
    "{count, plural, one {The {place} keeps its single line.} other {The other places keep their lines.}}",
  noRemedy:
    "The template offers no alternative here. Shorten the text or choose another.",
  page: "page {page}",
  place: "place {index}",
});

function placeWord(strings: Strings, target: FieldTarget, i: number): string {
  const name = placeName(target, i);
  if ("place" in name) return name.place.toLocaleLowerCase();
  if ("page" in name) return strings.t(FIT.page, { page: name.page });
  return strings.t(FIT.place, { index: name.index });
}

function statusOf(strings: Strings, target: FieldTarget): string {
  if (target.fits) return strings.t(FIT.fits);
  if (target.zoom != null) return strings.t(FIT.zoomOut);
  if (
    !target.overset &&
    target.lines != null &&
    target.maxLines != null &&
    target.lines > target.maxLines
  )
    return strings.t(FIT.tooManyLines, {
      count: target.lines - target.maxLines,
    });
  return strings.t(FIT.tooWide);
}

const FIT_SELECTION = "paged.view.fitSelection";

/** The fit of one field, shown when it does not fit somewhere or when a
 *  remedy is in force; nothing for a field that fits in its one place. */
export function FieldFit({
  row,
}: {
  row: TemplateFieldSummary;
}): ReactElement | null {
  const strings = useStrings();
  const client = useCanvasClient();
  const touch = useTouchSized();
  const touchStyle = touchTargetStyle(touch);
  const { setElementSelection } = useSelection();
  const registries = useRegistries();
  const [message, setMessage] = useState<string | null>(null);
  const targets = targetsOf(row);
  const several = hasSeveralTargets(row);
  const unfit = unfitTargets(row);
  const inForce = targets.filter((t) => t.remedy);
  if (fieldFits(row) && inForce.length === 0) return null;
  const label = (row.field.label ?? row.field.name).toLocaleLowerCase();

  const show = async (element: ElementId | null | undefined) => {
    if (!element) return;
    setElementSelection([element]);
    const commands = registries.commands;
    if (
      commands.get(FIT_SELECTION) &&
      commands.offered?.(FIT_SELECTION) !== false
    )
      await commands.invoke(FIT_SELECTION);
  };

  const apply = async (target: FieldTarget, remedy: Remedy | null) => {
    setMessage(null);
    const reply = await client.mutate({
      op: "applyFieldRemedy",
      args: {
        field: row.field.name,
        frameId: target.itemId,
        ...(remedy ? { remedy } : {}),
      },
    });
    if (reply.kind === "mutationFailed")
      setMessage(refusalText(reply.payload.error));
  };

  const first = unfit[0] ?? null;
  const firstIndex = first ? targets.indexOf(first) : -1;
  const where = first ? placeWord(strings, first, firstIndex) : "";
  return (
    <div
      data-field-fit={row.field.name}
      style={{ display: "grid", gap: space[1], fontSize: "var(--dock-text-2)" }}
    >
      {first ? (
        <StatusLine tone="warn" attr="data-field-overset">
          {several
            ? strings.t(FIT.notInFull, { field: label, place: where })
            : strings.t(FIT.notInFullHere, { field: label })}
        </StatusLine>
      ) : null}
      {several ? (
        <ul
          data-field-targets={row.field.name}
          style={{ margin: 0, padding: 0, listStyle: "none" }}
        >
          {targets.map((t, i) => (
            <li
              key={t.itemId}
              data-field-target={t.itemId}
              data-fits={t.fits ? "yes" : "no"}
              style={{ display: "flex", gap: space[2] }}
            >
              <span style={{ flex: 1 }}>
                {t.place ?? placeWord(strings, t, i)}
              </span>
              <span
                style={{
                  color: t.fits ? "var(--pg-muted-fg)" : "var(--pg-warning-fg)",
                  fontWeight: t.fits ? 400 : 600,
                }}
              >
                {statusOf(strings, t)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {first?.elementId ? (
        <div>
          <button
            type="button"
            data-field-show={row.field.name}
            data-field-show-target={first.itemId}
            style={{ ...touchStyle, color: "var(--pg-link)" }}
            onClick={() => void show(first.elementId)}
          >
            {several
              ? strings.t(FIT.showWhere, { place: where })
              : strings.t(FIT.showOnCard)}
          </button>
        </div>
      ) : null}
      {unfit.length > 0 &&
      (row.field.constraints?.remedies?.length ?? 0) > 0 ? (
        <section
          data-field-remedies={row.field.name}
          style={{ display: "grid", gap: space[1] }}
        >
          <div style={{ fontWeight: 600 }}>{strings.t(FIT.approved)}</div>
          {unfit.flatMap((t) =>
            remediesFor(row, t).map((r) => {
              const place = placeWord(strings, t, targets.indexOf(t));
              return (
                <button
                  key={`${t.itemId}:${r.kind}:${r.lines}`}
                  type="button"
                  data-field-remedy={`${r.kind}:${r.lines}`}
                  data-field-remedy-target={t.itemId}
                  style={{ ...touchStyle, textAlign: "start" }}
                  onClick={() => void apply(t, r)}
                >
                  <span style={{ display: "block", fontWeight: 600 }}>
                    {several
                      ? strings.t(FIT.takeLines, { lines: r.lines, place })
                      : strings.t(FIT.takeLinesHere, { lines: r.lines })}
                  </span>
                  <span style={{ color: "var(--pg-muted-fg)" }}>
                    {strings.t(FIT.keepsAll)}
                  </span>
                </button>
              );
            }),
          )}
          {unfit.every((t) => remediesFor(row, t).length === 0) ? (
            <span data-field-no-remedy style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(FIT.noRemedy)}
            </span>
          ) : null}
        </section>
      ) : null}
      {inForce.map((t) => {
        const i = targets.indexOf(t);
        const place = placeWord(strings, t, i);
        return (
          <div
            key={t.itemId}
            data-field-remedy-in-force={t.itemId}
            style={{ display: "flex", gap: space[2], alignItems: "center" }}
          >
            <span style={{ flex: 1 }}>
              {strings.t(FIT.inForce, { lines: t.remedy!.lines, place })}
            </span>
            <button
              type="button"
              data-field-remedy-undo={t.itemId}
              style={touchStyle}
              onClick={() => void apply(t, null)}
            >
              {strings.t(FIT.takeBack)}
            </button>
          </div>
        );
      })}
      {several && unfit.length > 0 && unfit.length < targets.length ? (
        <div style={{ color: "var(--pg-muted-fg)" }}>
          {strings.t(FIT.othersKeep, {
            count: targets.length - unfit.length,
            place: placeWord(
              strings,
              targets.find((t) => t.fits)!,
              targets.findIndex((t) => t.fits),
            ),
          })}
        </div>
      ) : null}
      <StatusLine tone="error" attr="data-field-fit-problem">
        {message}
      </StatusLine>
    </div>
  );
}
