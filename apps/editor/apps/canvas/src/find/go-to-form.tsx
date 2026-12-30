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

// The form of Layout ▸ Go to page… (find-ui.tsx holds the door and loads
// this with the first use, or in the background once the editor is up).

import { useState } from "react";
import type { CSSProperties } from "react";

import { FocusScope, useCollection, useEditorScope } from "@paged-media/shell";
import { color } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { pageDoorsOf } from "../plugins/plugin-pages";
import {
  goToMatches,
  type GoToMatch,
  type GoToPageRow,
  type GoToSectionRow,
} from "./find-model";
import { findStoreOf, patchFind } from "./find-state";
import {
  Action,
  M,
  buttons,
  dialog,
  fieldKeys,
  heading,
  inline,
  labelText,
  rowLabel,
} from "./find-parts";

export default function GoToForm() {
  const strings = useStrings();
  const scope = useEditorScope();
  const store = findStoreOf(scope);
  const pages = useCollection<GoToPageRow>("pages") ?? [];
  const sections = useCollection<GoToSectionRow>("sections") ?? [];
  const [value, setValue] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  // Direct Layout 13.06: a printed label first, by section; a label two
  // sections share lists both, and the view moves (one Back step) only
  // once one page is chosen.
  const matches = goToMatches(value, pages, sections);
  const target =
    matches.length === 1
      ? matches[0]!
      : (matches.find((m) => m.pageId === chosen) ?? null);
  const close = () => patchFind(store, { goTo: false });
  const go = () => {
    if (!target) return;
    void pageDoorsOf(scope).pages.goToPage(target.pageId, "page");
    close();
  };
  const sectionName = (m: GoToMatch): string | null =>
    m.section === null
      ? null
      : m.section.prefix
        ? strings.t(M.sectionPrefixed, {
            n: m.section.order,
            prefix: m.section.prefix,
          })
        : strings.t(M.section, { n: m.section.order });
  const describe = (m: GoToMatch): string => {
    const where = strings.t(M.pageOf, {
      n: m.position,
      count: pages.length,
    });
    const section = sectionName(m);
    return section
      ? `${m.label} · ${section} · ${where}`
      : `${m.label} · ${where}`;
  };
  return (
    <div
      role="dialog"
      aria-labelledby="go-to-title"
      data-goto-dialog=""
      data-panel-host=""
      style={{ ...dialog, width: "min(320px, 92vw)" }}
    >
      <FocusScope autoFocus restoreFocus>
        <h2 id="go-to-title" style={heading}>
          {strings.t(M.goToTitle)}
        </h2>
        <label style={rowLabel}>
          <span style={labelText}>{strings.t(M.pageLabel)}</span>
          <input
            type="text"
            data-goto-input=""
            value={value}
            placeholder={strings.t(M.pageRange, { count: pages.length })}
            onChange={(e) => {
              setValue(e.target.value);
              setChosen(null);
            }}
            onKeyDown={(e) => fieldKeys(e, go, close)}
            className="pg-input"
            style={{ flex: 1, minWidth: 0 }}
          />
        </label>
        <p data-goto-hint="" style={hint}>
          {strings.t(M.goToHint)}
        </p>
        {matches.length === 1 && (
          <p data-goto-match="" style={hint}>
            {describe(matches[0]!)}
          </p>
        )}
        {matches.length > 1 && (
          <fieldset data-goto-matches={matches.length} style={choices}>
            <legend style={hint}>
              {strings.t(M.labelShared, {
                label: matches[0]!.label,
                count: matches.length,
              })}
            </legend>
            {matches.map((m) => (
              <label key={m.pageId} style={inline}>
                <input
                  type="radio"
                  name="go-to-match"
                  data-goto-choice={m.pageId}
                  checked={chosen === m.pageId}
                  onChange={() => setChosen(m.pageId)}
                />
                <span>{describe(m)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div style={buttons}>
          <Action
            id="go"
            label={
              target
                ? strings.t(M.goToLabel, { label: target.label })
                : strings.t(M.go)
            }
            primary
            disabled={target === null}
            run={go}
          />
          <Action id="close" label={strings.t(M.cancel)} run={close} />
        </div>
      </FocusScope>
    </div>
  );
}

// -------------------------------------------------------- results panel

const hint: CSSProperties = {
  margin: "0 0 8px",
  fontSize: "var(--dock-text-2)",
  color: color.mutedFg,
};

const choices: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  margin: "0 0 8px",
  padding: 0,
  border: 0,
};
