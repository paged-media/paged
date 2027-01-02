/*
 * This file is part of paged (https://paged.media).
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

// Find and replace in the sheet: one form, in the Grid panel and in a
// worksheet. Enter and Next select and reveal the match after the active
// cell; Replace, the match toggles and the list of all matches sit under
// "Replace and options".

import { useEffect, useRef, useState, type CSSProperties } from "react";

import {
  Checkbox,
  color,
  Disclosure,
  font,
  radius,
  space,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { FindMatch } from "../engine";
import { GRID as M } from "../messages";
import { columnLabel, type WorkbookSession } from "../session";

const note: CSSProperties = {
  font: `var(--dock-text-2, 13px) ${font.sans}`,
  margin: 0,
};

export function FindReplace({
  session,
  request,
  onLeave,
}: {
  session: Pick<
    WorkbookSession,
    "findNext" | "findAll" | "replaceAll" | "goToCell"
  >;
  /** Counts the asks for the field: each one focuses it. */
  request: number;
  /** Escape in the field. */
  onLeave: () => void;
}) {
  const { t } = useStrings();
  const [findText, setFindText] = useState("");
  const [findStatus, setFindStatus] = useState<string | null>(null);
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [entireCell, setEntireCell] = useState(false);
  const [inFormulas, setInFormulas] = useState(false);
  const [hits, setHits] = useState<FindMatch[] | null>(null);
  const [findMsg, setFindMsg] = useState<string | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (request > 0) findInputRef.current?.focus();
  }, [request]);
  const findOpts = { matchCase, entireCell, inFormulas };
  const runFind = (backwards: boolean) => {
    const hit = session.findNext(findText, findOpts, backwards);
    setFindStatus(
      hit
        ? `${columnLabel(hit.col)}${hit.row + 1}`
        : findText
          ? t(M.noMatch)
          : null,
    );
  };
  const onFindAll = () => {
    if (!findText) return;
    const found = session.findAll(findText, findOpts, "sheet");
    setHits(found);
    setFindMsg(t(M.matches, { count: found.length }));
  };
  const onReplaceAll = () => {
    if (!findText) return;
    const res = session.replaceAll(findText, replacement, findOpts, "sheet");
    setHits(null); // stale after a replace
    setFindMsg(
      "error" in res
        ? res.error
        : t(res.skipped > 0 ? M.replacedSkipped : M.replaced, {
            occurrences: res.occurrences,
            cells: res.replacedCells,
            skipped: res.skipped,
          }),
    );
  };
  return (
    <>
      <div
        data-grid-find
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: space[1],
        }}
      >
        <input
          ref={findInputRef}
          data-find-input
          data-sheet-find-needle
          type="text"
          value={findText}
          placeholder={t(M.findPlaceholder)}
          aria-label={t(M.findPlaceholder)}
          onChange={(e) => {
            setFindText(e.target.value);
            setFindStatus(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              runFind(e.shiftKey);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onLeave();
            }
          }}
          className="pg-input font-mono"
          style={{ flex: "1 1 120px", minWidth: 0 }}
        />
        <button
          type="button"
          data-find-prev
          disabled={!findText}
          title={findText ? t(M.prevTitle) : t(M.typeFirst)}
          onClick={() => runFind(true)}
          className="pg-outline-button"
        >
          {t(M.prev)}
        </button>
        <button
          type="button"
          data-find-next
          disabled={!findText}
          title={findText ? t(M.nextTitle) : t(M.typeFirst)}
          onClick={() => runFind(false)}
          className="pg-outline-button"
        >
          {t(M.next)}
        </button>
        <button
          type="button"
          data-sheet-find
          disabled={!findText}
          title={findText ? t(M.findAllTitle) : t(M.typeFirst)}
          onClick={onFindAll}
          className="pg-outline-button"
        >
          {t(M.findAll)}
        </button>
        {findStatus && (
          <span
            data-find-status
            style={{
              alignSelf: "center",
              font: `var(--dock-text-2, 13px) ${font.sans}`,
              color: "var(--pg-muted-fg)",
            }}
          >
            {findStatus}
          </span>
        )}
      </div>
      <Disclosure
        summary={t(M.replaceOptions)}
        data-sheet-replace-section
        style={{ font: `var(--dock-text, 14px) ${font.sans}` }}
        summaryStyle={{ color: color.mutedFg }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: space[1],
            marginTop: space[1],
          }}
        >
          <input
            data-sheet-find-replacement
            type="text"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            placeholder={t(M.replaceWith)}
            aria-label={t(M.replaceWith)}
            className="pg-input font-mono"
            style={{ flex: "1 1 120px", minWidth: 0 }}
          />
          <button
            type="button"
            data-sheet-replace-all
            disabled={!findText}
            title={findText ? t(M.replaceAllTitle) : t(M.typeFirst)}
            onClick={onReplaceAll}
            className="pg-outline-button"
          >
            {t(M.replaceAll)}
          </button>
        </div>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: space[2],
            marginTop: space[1],
          }}
        >
          {(
            [
              ["data-sheet-find-case", t(M.matchCase), matchCase, setMatchCase],
              [
                "data-sheet-find-entire",
                t(M.entireCell),
                entireCell,
                setEntireCell,
              ],
              [
                "data-sheet-find-formulas",
                t(M.inFormulas),
                inFormulas,
                setInFormulas,
              ],
            ] as const
          ).map(([attr, label, checked, set]) => (
            <Checkbox
              key={attr}
              label={label}
              checked={checked}
              onChange={set}
              labelProps={{
                style: {
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  color: "var(--pg-fg)",
                },
              }}
              inputProps={{ [attr]: true }}
            />
          ))}
        </div>
      </Disclosure>
      {findMsg && (
        <p
          data-sheet-find-msg
          role="status"
          style={{
            ...note,
            marginTop: 0,
            color: "var(--pg-fg)",
            fontSize: "var(--dock-text, 14px)",
          }}
        >
          {findMsg}
        </p>
      )}
      {hits && hits.length > 0 && (
        <ul
          data-sheet-find-hits
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            maxHeight: 160,
            overflowY: "auto",
            border: "1px solid var(--pg-border)",
            borderRadius: radius.sm,
          }}
        >
          {hits.map((h, i) => (
            <li key={`${h.sheet}:${h.row}:${h.col}:${i}`}>
              <button
                type="button"
                data-sheet-find-hit={`${h.row}:${h.col}`}
                onClick={() => session.goToCell(h.sheet, h.row, h.col)}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  font: `var(--dock-text, 14px) ${font.sans}`,
                  color: "var(--pg-fg)",
                  background: "none",
                  border: "none",
                  padding: "3px 6px",
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    fontFamily: font.mono,
                    fontSize: "var(--dock-text-2, 13px)",
                  }}
                >
                  {columnLabel(h.col)}
                  {h.row + 1}
                </span>{" "}
                {h.excerpt}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
