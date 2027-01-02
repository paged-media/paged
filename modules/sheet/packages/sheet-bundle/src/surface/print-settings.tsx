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
// How a sheet is printed (sheet ADR 548), beside the page that shows it:
// every change is written into the workbook at once, as one undo step.

import { useState, type ComponentType, type CSSProperties } from "react";

import { PT_PER_MM } from "@paged-media/helpers";
import type { NumericFieldProps } from "@paged-media/plugin-api";
import { Checkbox, Disclosure, FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type {
  HeadFootSections,
  PageSetup,
  PageSetupChange,
} from "../engine-print";
import { PRINT } from "../messages";
import { printsOnLetter } from "../printing";
import type { WorkbookSession } from "../session";
import { useSessionView } from "./surface-link";

export const settingRow: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "96px minmax(0, 1fr)",
  alignItems: "center",
  gap: 8,
};
const group: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  paddingTop: 8,
};
const note: CSSProperties = {
  margin: 0,
  color: "var(--pg-muted-fg, #5b5b57)",
};

const inch = (n: number) => n * 72;

/** Excel's margins by name. */
const MARGINS = {
  normal: margins(0.7, 0.75, 0.3),
  narrow: margins(0.25, 0.75, 0.3),
  wide: margins(1, 1, 0.5),
} satisfies Record<string, PageSetup["margins"]>;

function margins(side: number, end: number, edge: number) {
  return {
    left: inch(side),
    right: inch(side),
    top: inch(end),
    bottom: inch(end),
    header: inch(edge),
    footer: inch(edge),
  };
}

const MARGIN_KEYS = [
  "top",
  "bottom",
  "left",
  "right",
  "header",
  "footer",
] as const;

type MarginsName = keyof typeof MARGINS | "own";

const marginsName = (now: PageSetup["margins"]): MarginsName =>
  (Object.keys(MARGINS) as (keyof typeof MARGINS)[]).find((name) =>
    MARGIN_KEYS.every((key) => Math.abs(MARGINS[name][key] - now[key]) < 0.1),
  ) ?? "own";

type Sizing = "percent" | "page" | "columns" | "rows" | "pages";

function sizingOf({ fit }: PageSetup): Sizing {
  if (!fit) return "percent";
  const { wide, tall } = fit;
  if (wide === 1 && tall === 1) return "page";
  if (wide === 1 && tall === 0) return "columns";
  return wide === 0 && tall === 1 ? "rows" : "pages";
}

const FITS: Record<Sizing, PageSetup["fit"]> = {
  percent: null,
  page: { wide: 1, tall: 1 },
  columns: { wide: 1, tall: 0 },
  rows: { wide: 0, tall: 1 },
  pages: { wide: 1, tall: 1 },
};

export function PrintSettings({
  session,
  sheet,
  name,
  NumericField,
}: {
  session: WorkbookSession;
  sheet: number;
  /** The sheet's name, where several are printed. */
  name: string | null;
  NumericField: ComponentType<NumericFieldProps>;
}) {
  const { t } = useStrings();
  const setup = useSessionView(session, () => session.pageSetup(sheet));
  const papers = useSessionView(session, () => session.paperSizes());
  // A chart sheet fills its page and has no cells to set.
  const cells = useSessionView(
    session,
    () => session.sheets().find((s) => s.id === sheet)?.kind !== "chartsheet",
  );
  const [refused, setRefused] = useState<string | null>(null);
  // Chosen here, though the sheet's own numbers are still one of the others.
  const [own, setOwn] = useState<{ pages?: boolean; margins?: boolean }>({});
  if (!setup) return null;
  const set = (change: PageSetupChange): boolean => {
    const r = session.setPageSetup(sheet, change);
    setRefused(r.ok ? null : r.message);
    return r.ok;
  };
  const sizing = own.pages && setup.fit ? "pages" : sizingOf(setup);
  const edges = own.margins ? "own" : marginsName(setup.margins);
  const mm = (pt: number) => Math.round(pt / PT_PER_MM);

  return (
    <>
      {name === null ? null : (
        <p style={{ ...note, paddingTop: 4 }}>
          {t(PRINT.settingsOf, { sheet: name })}
        </p>
      )}
      <label style={settingRow}>
        {t(PRINT.paper)}
        <FieldSelect
          className="pg-select"
          value={setup.paper.id ?? "own"}
          onChange={(e) =>
            void set({ paper: { id: Number(e.currentTarget.value) } })
          }
        >
          {papers.some((p) => p.id === setup.paper.id) ? null : (
            <option value={setup.paper.id ?? "own"} disabled>
              {setup.paper.name ??
                t(PRINT.ownPaper, {
                  width: mm(setup.paper.width),
                  height: mm(setup.paper.height),
                })}
            </option>
          )}
          {papers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </FieldSelect>
      </label>
      <label style={settingRow}>
        {t(PRINT.orientation)}
        <FieldSelect
          className="pg-select"
          value={setup.orientation}
          onChange={(e) =>
            void set({
              orientation: e.currentTarget.value as PageSetup["orientation"],
            })
          }
        >
          <option value="portrait">{t(PRINT.portrait)}</option>
          <option value="landscape">{t(PRINT.landscape)}</option>
        </FieldSelect>
      </label>
      {cells ? (
        <>
          <label style={settingRow}>
            {t(PRINT.size)}
            <FieldSelect
              className="pg-select"
              value={sizing}
              onChange={(e) => {
                const next = e.currentTarget.value as Sizing;
                setOwn({ ...own, pages: next === "pages" });
                set({
                  fit: next === "pages" && setup.fit ? setup.fit : FITS[next],
                });
              }}
            >
              <option value="percent">{t(PRINT.percent)}</option>
              <option value="page">{t(PRINT.onePage)}</option>
              <option value="columns">{t(PRINT.oneWide)}</option>
              <option value="rows">{t(PRINT.oneTall)}</option>
              <option value="pages">{t(PRINT.pages)}</option>
            </FieldSelect>
          </label>
          {sizing === "percent" ? (
            <label style={settingRow}>
              {t(PRINT.scale)}
              <NumericField
                value={setup.scale}
                min={10}
                max={400}
                suffix="%"
                ariaLabel={t(PRINT.scale)}
                onCommit={(scale) => void set({ scale: Math.round(scale) })}
              />
            </label>
          ) : null}
          {sizing === "pages" && setup.fit
            ? (["wide", "tall"] as const).map((way) => (
                <label key={way} style={settingRow}>
                  {t(PRINT[way])}
                  <NumericField
                    value={setup.fit![way] || null}
                    min={0}
                    max={32767}
                    placeholder={t(PRINT.anyNumber)}
                    ariaLabel={t(PRINT[way])}
                    onCommit={(n) =>
                      void set({ fit: { ...setup.fit!, [way]: Math.round(n) } })
                    }
                    onClear={() =>
                      void set({ fit: { ...setup.fit!, [way]: 0 } })
                    }
                  />
                </label>
              ))
            : null}
        </>
      ) : null}
      <label style={settingRow}>
        {t(PRINT.margins)}
        <FieldSelect
          className="pg-select"
          value={edges}
          onChange={(e) => {
            const next = e.currentTarget.value as MarginsName;
            setOwn({ ...own, margins: next === "own" });
            if (next !== "own") set({ margins: MARGINS[next] });
          }}
        >
          <option value="normal">{t(PRINT.normal)}</option>
          <option value="narrow">{t(PRINT.narrow)}</option>
          <option value="wide">{t(PRINT.wideMargins)}</option>
          <option value="own">{t(PRINT.ownMargins)}</option>
        </FieldSelect>
      </label>
      {edges === "own"
        ? MARGIN_KEYS.map((key) => (
            <label key={key} style={settingRow}>
              {t(PRINT[key])}
              <NumericField
                value={setup.margins[key]}
                length
                unit={printsOnLetter() ? "in" : "mm"}
                min={0}
                ariaLabel={t(PRINT[key])}
                onCommit={(pt) =>
                  void set({ margins: { ...setup.margins, [key]: pt } })
                }
              />
            </label>
          ))
        : null}
      {cells ? (
        <>
          <Checkbox
            label={t(PRINT.gridlines)}
            checked={setup.gridlines}
            onChange={(gridlines) => void set({ gridlines })}
          />
          <Checkbox
            label={t(PRINT.headings)}
            checked={setup.headings}
            onChange={(headings) => void set({ headings })}
          />
          <Checkbox
            label={t(PRINT.centerAcross)}
            checked={setup.centered.h}
            onChange={(h) => void set({ centered: { ...setup.centered, h } })}
          />
          <Checkbox
            label={t(PRINT.centerDown)}
            checked={setup.centered.v}
            onChange={(v) => void set({ centered: { ...setup.centered, v } })}
          />
          <TextSetting
            label={t(PRINT.area)}
            value={setup.areas.join(", ")}
            hint={t(PRINT.areaHint)}
            commit={(text) =>
              set({
                areas: text
                  .split(/[,;]/)
                  .map((a) => a.trim())
                  .filter(Boolean),
              })
            }
          />
          <Disclosure summary={t(PRINT.repeat)}>
            <div style={group}>
              <TextSetting
                label={t(PRINT.repeatRows)}
                value={setup.titles.rows ?? ""}
                placeholder="1:1"
                commit={(text) =>
                  set({ titles: { ...setup.titles, rows: text || null } })
                }
              />
              <TextSetting
                label={t(PRINT.repeatColumns)}
                value={setup.titles.cols ?? ""}
                placeholder="A:A"
                commit={(text) =>
                  set({ titles: { ...setup.titles, cols: text || null } })
                }
              />
            </div>
          </Disclosure>
        </>
      ) : null}
      <Disclosure summary={t(PRINT.headFoot)}>
        <div style={group}>
          {(["header", "footer"] as const).map((part) => (
            <Sections
              key={part}
              part={t(PRINT[part])}
              value={setup[part]}
              commit={(next) => set({ [part]: next })}
            />
          ))}
          <p style={note}>{t(PRINT.headFootHint)}</p>
          {setup.evenPages || setup.firstPageText ? (
            <p style={note}>{t(PRINT.otherHeadFoot)}</p>
          ) : null}
        </div>
      </Disclosure>
      <Disclosure summary={t(PRINT.more)}>
        <div style={group}>
          {cells ? (
            <label style={settingRow}>
              {t(PRINT.order)}
              <FieldSelect
                className="pg-select"
                value={setup.order}
                onChange={(e) =>
                  void set({
                    order: e.currentTarget.value as PageSetup["order"],
                  })
                }
              >
                <option value="downThenOver">{t(PRINT.downThenOver)}</option>
                <option value="overThenDown">{t(PRINT.overThenDown)}</option>
              </FieldSelect>
            </label>
          ) : null}
          <label style={settingRow}>
            {t(PRINT.firstPage)}
            <NumericField
              value={setup.firstPage}
              placeholder={t(PRINT.automatic)}
              ariaLabel={t(PRINT.firstPage)}
              onCommit={(n) => void set({ firstPage: Math.round(n) })}
              onClear={() => void set({ firstPage: null })}
            />
          </label>
          {cells ? (
            <label style={settingRow}>
              {t(PRINT.errors)}
              <FieldSelect
                className="pg-select"
                value={setup.errors}
                onChange={(e) =>
                  void set({
                    errors: e.currentTarget.value as PageSetup["errors"],
                  })
                }
              >
                <option value="displayed">{t(PRINT.errorsDisplayed)}</option>
                <option value="blank">{t(PRINT.errorsBlank)}</option>
                <option value="dash">--</option>
                <option value="NA">#N/A</option>
              </FieldSelect>
            </label>
          ) : null}
        </div>
      </Disclosure>
      {refused ? (
        <p
          role="alert"
          style={{ margin: 0, color: "var(--pg-danger, #b42318)" }}
        >
          {refused}
        </p>
      ) : null}
    </>
  );
}

/** A setting typed as text: Enter or leaving the field writes it, Esc puts
 *  back what was there. */
function TextSetting({
  label,
  value,
  hint,
  placeholder,
  commit,
}: {
  label: string;
  value: string;
  hint?: string;
  placeholder?: string;
  commit: (text: string) => boolean;
}) {
  /** What is typed and not written yet, or was refused. */
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const write = () => {
    if (draft === null) return;
    const text = draft.trim();
    const ok = text === value || commit(text);
    setRefused(!ok);
    if (ok) setDraft(null);
  };
  return (
    <label style={settingRow}>
      {label}
      <input
        className="pg-input"
        value={draft ?? value}
        placeholder={placeholder}
        title={hint}
        spellCheck={false}
        aria-invalid={refused || undefined}
        onChange={(e) => {
          setDraft(e.currentTarget.value);
          setRefused(false);
        }}
        onBlur={write}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            write();
          } else if (e.key === "Escape" && draft !== null) {
            e.preventDefault();
            e.stopPropagation();
            setDraft(null);
            setRefused(false);
          }
        }}
      />
    </label>
  );
}

/** The three parts of a header or a footer. */
function Sections({
  part,
  value,
  commit,
}: {
  part: string;
  value: HeadFootSections;
  commit: (next: HeadFootSections) => boolean;
}) {
  const { t } = useStrings();
  const words = {
    left: PRINT.sectionLeft,
    center: PRINT.sectionCenter,
    right: PRINT.sectionRight,
  };
  return (
    <>
      {(["left", "center", "right"] as const).map((at) => (
        <TextSetting
          key={at}
          label={t(words[at], { part })}
          value={value[at]}
          commit={(text) => commit({ ...value, [at]: text })}
        />
      ))}
    </>
  );
}
