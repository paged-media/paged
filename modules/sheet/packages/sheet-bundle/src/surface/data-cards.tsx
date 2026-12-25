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

// The data cards of the sheet bar (sheet ADR 517): the entry alert, Data
// validation, the AutoFilter menu, Sort and Goal Seek. Like paste special
// they hang under the bar, which is not scaled with the frame, so they read
// at any zoom. Each card takes a snapshot of what it edits when it opens
// (as Excel's dialogs do) and hands the answer to the session; the engine
// decides what it means.

import {
  Checkbox,
  ColorInput,
  FieldSelect,
  FieldTextarea,
} from "@paged-media/panel-kit";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useStrings } from "@paged-media/strings";
import type { NumericFieldProps } from "@paged-media/plugin-api";

import type { WorkbookSession } from "../session";
import type {
  FilterColumnValues,
  FilterCriterion,
  SortKey,
  ValidationRuleArg,
  ValidationRuleInfo,
} from "../engine-w2";
import { CARDS } from "../messages";
import { parseA1Range, type DataToolsApi } from "../data-tools";
import { a1OfRange } from "../../../sheet-host-model/src";

/** What the cards need from the session. */
export type DataCardSession = DataToolsApi &
  Pick<
    WorkbookSession,
    "activeCell" | "onDidChange" | "undoCellEdit" | "state" | "startCellComment"
  >;

interface CardChrome {
  style: CSSProperties;
  button: CSSProperties;
  /** Hand the keys back to the grid. */
  done: () => void;
  /** The host's numeric field (editor ADR 1216). */
  NumericField: ComponentType<NumericFieldProps>;
}

const group: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  flexWrap: "wrap",
};
const column: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
};
const field: CSSProperties = {
  font: "12px var(--font-sans, sans-serif)",
  padding: "2px 6px",
  border: "1px solid var(--pg-border, #c9c9c4)",
  borderRadius: 4,
  background: "var(--pg-bg, #ffffff)",
  color: "var(--pg-fg, #1a1a1a)",
};
const muted: CSSProperties = { color: "var(--pg-muted-fg, #5b5b57)" };

/** The frame every card shares: under the bar, Esc cancels, Enter
 *  submits (outside multi-line fields). */
function Card({
  label,
  testId,
  chrome,
  onCancel,
  onSubmit,
  minWidth = 320,
  role = "dialog",
  children,
}: {
  label: string;
  testId: string;
  chrome: CardChrome;
  onCancel: () => void;
  onSubmit?: () => void;
  minWidth?: number;
  role?: "dialog" | "alertdialog";
  children: ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      role={role}
      aria-label={label}
      style={{
        ...chrome.style,
        position: "absolute",
        top: "calc(100% + 4px)",
        left: 0,
        minWidth,
        maxWidth: 520,
        flexDirection: "column",
        alignItems: "stretch",
        gap: 8,
        padding: 10,
        zIndex: 3,
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        } else if (
          e.key === "Enter" &&
          onSubmit &&
          !(e.target instanceof HTMLTextAreaElement) &&
          !(e.target instanceof HTMLButtonElement)
        ) {
          e.preventDefault();
          e.stopPropagation();
          onSubmit();
        }
      }}
    >
      <strong>{label}</strong>
      {children}
    </div>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <div style={{ ...group, justifyContent: "flex-end" }}>{children}</div>;
}

// ── the entry alert ───────────────────────────────────────────────────

// The words the engine gives an alert whose rule has none of its own.
const ENGINE_DEFAULT_TITLE = "Microsoft Excel";
const ENGINE_DEFAULT_MESSAGE =
  "This value doesn't match the data validation restrictions defined for this cell.";

/** Excel's alert on an entry its validation holds back (or a locked cell):
 *  Stop offers to edit again or discard, Warning also to keep the entry,
 *  Information to keep or discard it; a protected cell only closes. A rule
 *  without words of its own gets Paged's, not the engine's defaults. */
export function EntryAlertCard({
  session,
  chrome,
}: {
  session: DataCardSession;
  chrome: CardChrome;
}) {
  const { t } = useStrings();
  const [alert] = useState(() => session.entryAlert());
  const first = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, []);
  if (!alert) return null;
  const answer = (a: Parameters<DataCardSession["answerEntryAlert"]>[0]) => {
    session.answerEntryAlert(a);
    chrome.done();
  };
  const choices: [
    Parameters<DataCardSession["answerEntryAlert"]>[0],
    string,
  ][] = alert.protected
    ? [["ok", t(CARDS.close)]]
    : alert.style === "stop"
      ? [
          ["retry", t(CARDS.editEntry)],
          ["cancel", t(CARDS.discardEntry)],
        ]
      : alert.style === "warning"
        ? [
            ["yes", t(CARDS.keepEntry)],
            ["no", t(CARDS.editEntry)],
            ["cancel", t(CARDS.discardEntry)],
          ]
        : [
            ["ok", t(CARDS.keepEntry)],
            ["cancel", t(CARDS.discardEntry)],
          ];
  const title = alert.protected
    ? t(CARDS.protectedTitle)
    : alert.title && alert.title !== ENGINE_DEFAULT_TITLE
      ? alert.title
      : t(
          alert.style === "stop"
            ? CARDS.stopTitle
            : alert.style === "warning"
              ? CARDS.warningTitle
              : CARDS.infoTitle,
        );
  const message = alert.protected
    ? t(CARDS.protectedMessage)
    : alert.message && alert.message !== ENGINE_DEFAULT_MESSAGE
      ? alert.message
      : t(CARDS.defaultMessage);
  const icon =
    alert.style === "stop" ? "⛔" : alert.style === "warning" ? "⚠️" : "ℹ️";
  return (
    <Card
      label={title}
      testId="sheet-entry-alert"
      role="alertdialog"
      chrome={chrome}
      onCancel={() => answer(alert.protected ? "ok" : "cancel")}
    >
      <div style={{ ...group, flexWrap: "nowrap", alignItems: "flex-start" }}>
        <span aria-hidden="true" style={{ fontSize: 18 }}>
          {icon}
        </span>
        <span style={{ whiteSpace: "pre-wrap" }}>
          {message}
          {alert.style === "warning" && !alert.protected ? (
            <>
              <br />
              {t(CARDS.keepQuestion)}
            </>
          ) : null}
        </span>
      </div>
      <Buttons>
        {choices.map(([value, text], i) => (
          <button
            key={value}
            type="button"
            ref={i === 0 ? first : undefined}
            data-testid={`sheet-entry-alert-${value}`}
            style={chrome.button}
            onClick={() => answer(value)}
          >
            {text}
          </button>
        ))}
      </Buttons>
    </Card>
  );
}

// ── data validation ───────────────────────────────────────────────────

type RuleType = NonNullable<ValidationRuleArg["type"]>;

const ALLOW: [RuleType, string][] = [
  ["any", CARDS.anyValue],
  ["whole", CARDS.wholeNumber],
  ["decimal", CARDS.decimal],
  ["list", CARDS.list],
  ["date", CARDS.date],
  ["time", CARDS.time],
  ["textLength", CARDS.textLength],
  ["custom", CARDS.custom],
];

const OPERATORS: [string, string][] = [
  ["between", CARDS.opBetween],
  ["notBetween", CARDS.opNotBetween],
  ["equal", CARDS.opEqual],
  ["notEqual", CARDS.opNotEqual],
  ["greaterThan", CARDS.opGreater],
  ["lessThan", CARDS.opLess],
  ["greaterThanOrEqual", CARDS.opGreaterEqual],
  ["lessThanOrEqual", CARDS.opLessEqual],
];

/** A stored formula as the card shows it: `=10` → `10`, an inline list
 *  `="a,b"` → `a,b`; anything else keeps its `=`. */
function shownFormula(f: string | null | undefined): string {
  if (!f) return "";
  const inline = /^="(.*)"$/s.exec(f);
  if (inline) return inline[1]!.replace(/""/g, '"');
  const body = f.startsWith("=") ? f.slice(1) : f;
  return /^-?\d+(\.\d+)?$/.test(body) ? body : f;
}

interface ValidationForm {
  type: RuleType;
  operator: string;
  formula1: string;
  formula2: string;
  allowBlank: boolean;
  inCellDropdown: boolean;
  showInput: boolean;
  promptTitle: string;
  prompt: string;
  showError: boolean;
  errorStyle: "stop" | "warning" | "information";
  errorTitle: string;
  error: string;
}

function formOf(rule: ValidationRuleInfo | null): ValidationForm {
  return {
    type: !rule || rule.type === "none" ? "any" : rule.type,
    operator: rule?.operator || "between",
    formula1: shownFormula(rule?.formula1),
    formula2: shownFormula(rule?.formula2),
    allowBlank: rule?.allowBlank ?? true,
    inCellDropdown: rule?.inCellDropdown ?? true,
    showInput: rule?.showInput ?? true,
    promptTitle: rule?.promptTitle ?? "",
    prompt: rule?.prompt ?? "",
    showError: rule?.showError ?? true,
    errorStyle: rule?.errorStyle ?? "stop",
    errorTitle: rule?.errorTitle ?? "",
    error: rule?.error ?? "",
  };
}

/** The form as the engine's rule argument. */
export function ruleOfForm(f: ValidationForm): ValidationRuleArg {
  const rule: ValidationRuleArg = {
    type: f.type,
    allowBlank: f.allowBlank,
    showInput: f.showInput,
    promptTitle: f.promptTitle,
    prompt: f.prompt,
    showError: f.showError,
    errorStyle: f.errorStyle,
    errorTitle: f.errorTitle,
    error: f.error,
  };
  if (f.type === "list") {
    rule.inCellDropdown = f.inCellDropdown;
    const src = f.formula1.trim();
    if (src.startsWith("=")) rule.formula1 = src;
    else
      rule.listItems = src
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== "");
  } else if (f.type === "custom") {
    rule.formula1 = f.formula1;
  } else if (f.type !== "any") {
    rule.operator = f.operator;
    rule.formula1 = f.formula1;
    if (f.operator === "between" || f.operator === "notBetween")
      rule.formula2 = f.formula2;
  }
  return rule;
}

type ValidationTab = "settings" | "input" | "error";

export function ValidationCard({
  session,
  chrome,
}: {
  session: DataCardSession;
  chrome: CardChrome;
}) {
  const { t } = useStrings();
  const [draft] = useState(() => session.validationDraft());
  const [form, setForm] = useState<ValidationForm>(() =>
    formOf(draft?.rule ?? null),
  );
  const [tab, setTab] = useState<ValidationTab>("settings");
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ValidationForm>(k: K, v: ValidationForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const cancel = () => {
    session.closeDataCard();
    chrome.done();
  };
  const ok = () => {
    const r = session.applyValidation(ruleOfForm(form));
    if (!r.ok) return setError(r.message);
    session.closeDataCard();
    chrome.done();
  };
  const clearAll = () => setForm(formOf(null));
  const binary = form.operator === "between" || form.operator === "notBetween";
  const usesOperator = !["any", "list", "custom"].includes(form.type);
  const valueLabels =
    form.type === "date"
      ? [CARDS.startDate, CARDS.endDate, CARDS.date]
      : form.type === "time"
        ? [CARDS.startTime, CARDS.endTime, CARDS.time]
        : form.type === "textLength"
          ? [CARDS.minimum, CARDS.maximum, CARDS.length]
          : [CARDS.minimum, CARDS.maximum, CARDS.value];
  const valueLabel = valueLabels.map((key) => t(key));
  const tabButton = (id: ValidationTab, text: string) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={tab === id}
      style={{
        ...chrome.button,
        ...(tab === id ? { background: "var(--pg-accent-bg, #e6eefc)" } : null),
      }}
      onClick={() => setTab(id)}
    >
      {text}
    </button>
  );
  return (
    <Card
      label={t(CARDS.dataValidation)}
      testId="sheet-validation-card"
      chrome={chrome}
      onCancel={cancel}
      onSubmit={ok}
      minWidth={380}
    >
      <span style={muted}>
        {t(CARDS.appliesTo, { range: draft?.range ?? "—" })}
      </span>
      <div role="tablist" style={group}>
        {tabButton("settings", t(CARDS.settings))}
        {tabButton("input", t(CARDS.inputMessage))}
        {tabButton("error", t(CARDS.errorAlert))}
      </div>
      {tab === "settings" ? (
        <div role="tabpanel" style={column}>
          <label style={group}>
            {t(CARDS.allow)}
            <FieldSelect
              data-testid="sheet-validation-type"
              value={form.type}
              style={field}
              onChange={(e) => set("type", e.currentTarget.value as RuleType)}
            >
              {ALLOW.map(([v, text]) => (
                <option key={v} value={v}>
                  {t(text)}
                </option>
              ))}
            </FieldSelect>
            {form.type !== "any" ? (
              <Checkbox
                label={t(CARDS.ignoreBlank)}
                checked={form.allowBlank}
                onChange={(on) => set("allowBlank", on)}
              />
            ) : null}
          </label>
          {usesOperator ? (
            <label style={group}>
              {t(CARDS.data)}
              <FieldSelect
                data-testid="sheet-validation-operator"
                value={form.operator}
                style={field}
                onChange={(e) => set("operator", e.currentTarget.value)}
              >
                {OPERATORS.map(([v, text]) => (
                  <option key={v} value={v}>
                    {t(text)}
                  </option>
                ))}
              </FieldSelect>
            </label>
          ) : null}
          {usesOperator ? (
            <>
              <label style={group}>
                {binary ? valueLabel[0] : valueLabel[2]}
                <input
                  data-testid="sheet-validation-formula1"
                  value={form.formula1}
                  style={{ ...field, flex: 1 }}
                  onChange={(e) => set("formula1", e.currentTarget.value)}
                />
              </label>
              {binary ? (
                <label style={group}>
                  {valueLabel[1]}
                  <input
                    data-testid="sheet-validation-formula2"
                    value={form.formula2}
                    style={{ ...field, flex: 1 }}
                    onChange={(e) => set("formula2", e.currentTarget.value)}
                  />
                </label>
              ) : null}
            </>
          ) : null}
          {form.type === "list" ? (
            <>
              <label style={group}>
                {t(CARDS.source)}
                <input
                  data-testid="sheet-validation-source"
                  value={form.formula1}
                  placeholder={t(CARDS.sourceExample)}
                  style={{ ...field, flex: 1 }}
                  onChange={(e) => set("formula1", e.currentTarget.value)}
                />
              </label>
              <Checkbox
                label={t(CARDS.inCellDropdown)}
                checked={form.inCellDropdown}
                onChange={(on) => set("inCellDropdown", on)}
              />
            </>
          ) : null}
          {form.type === "custom" ? (
            <label style={group}>
              {t(CARDS.formula)}
              <input
                data-testid="sheet-validation-formula1"
                value={form.formula1}
                placeholder="=A1>0"
                style={{ ...field, flex: 1 }}
                onChange={(e) => set("formula1", e.currentTarget.value)}
              />
            </label>
          ) : null}
        </div>
      ) : null}
      {tab === "input" ? (
        <div role="tabpanel" style={column}>
          <Checkbox
            label={t(CARDS.showInput)}
            checked={form.showInput}
            onChange={(on) => set("showInput", on)}
          />
          <label style={group}>
            {t(CARDS.title)}
            <input
              data-testid="sheet-validation-prompt-title"
              value={form.promptTitle}
              style={{ ...field, flex: 1 }}
              onChange={(e) => set("promptTitle", e.currentTarget.value)}
            />
          </label>
          <label style={column}>
            {t(CARDS.inputMessage)}
            <FieldTextarea
              data-testid="sheet-validation-prompt"
              value={form.prompt}
              rows={3}
              style={field}
              onChange={(e) => set("prompt", e.currentTarget.value)}
            />
          </label>
        </div>
      ) : null}
      {tab === "error" ? (
        <div role="tabpanel" style={column}>
          <Checkbox
            label={t(CARDS.showError)}
            checked={form.showError}
            onChange={(on) => set("showError", on)}
          />
          <label style={group}>
            {t(CARDS.alertStyle)}
            <FieldSelect
              data-testid="sheet-validation-style"
              value={form.errorStyle}
              style={field}
              onChange={(e) =>
                set(
                  "errorStyle",
                  e.currentTarget.value as ValidationForm["errorStyle"],
                )
              }
            >
              <option value="stop">{t(CARDS.stop)}</option>
              <option value="warning">{t(CARDS.warning)}</option>
              <option value="information">{t(CARDS.information)}</option>
            </FieldSelect>
          </label>
          <label style={group}>
            {t(CARDS.title)}
            <input
              data-testid="sheet-validation-error-title"
              value={form.errorTitle}
              style={{ ...field, flex: 1 }}
              onChange={(e) => set("errorTitle", e.currentTarget.value)}
            />
          </label>
          <label style={column}>
            {t(CARDS.errorMessage)}
            <FieldTextarea
              data-testid="sheet-validation-error"
              value={form.error}
              rows={3}
              style={field}
              onChange={(e) => set("error", e.currentTarget.value)}
            />
          </label>
        </div>
      ) : null}
      {error ? (
        <span role="alert" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
      <div style={{ ...group, justifyContent: "space-between" }}>
        <button type="button" style={chrome.button} onClick={clearAll}>
          {t(CARDS.clearAll)}
        </button>
        <span style={group}>
          <button type="button" style={chrome.button} onClick={cancel}>
            {t(CARDS.cancel)}
          </button>
          <button
            type="button"
            data-testid="sheet-validation-ok"
            style={chrome.button}
            onClick={ok}
          >
            {t(CARDS.apply)}
          </button>
        </span>
      </div>
    </Card>
  );
}

// ── the AutoFilter menu ───────────────────────────────────────────────

/** The Custom AutoFilter's comparisons: each an operator and how the value
 *  is written (Excel's wildcards for begins / ends / contains). */
const CUSTOM_OPS: [
  id: string,
  text: string,
  op: string,
  wrap: (v: string) => string,
][] = [
  ["equal", CARDS.cEquals, "equal", (v) => v],
  ["notEqual", CARDS.cNotEquals, "notEqual", (v) => v],
  ["greaterThan", CARDS.cGreater, "greaterThan", (v) => v],
  ["greaterThanOrEqual", CARDS.cGreaterEqual, "greaterThanOrEqual", (v) => v],
  ["lessThan", CARDS.cLess, "lessThan", (v) => v],
  ["lessThanOrEqual", CARDS.cLessEqual, "lessThanOrEqual", (v) => v],
  ["beginsWith", CARDS.cBegins, "equal", (v) => `${v}*`],
  ["notBeginsWith", CARDS.cNotBegins, "notEqual", (v) => `${v}*`],
  ["endsWith", CARDS.cEnds, "equal", (v) => `*${v}`],
  ["notEndsWith", CARDS.cNotEnds, "notEqual", (v) => `*${v}`],
  ["contains", CARDS.cContains, "equal", (v) => `*${v}*`],
  ["notContains", CARDS.cNotContains, "notEqual", (v) => `*${v}*`],
];

/** One custom condition as the engine takes it. */
export function customCondition(
  id: string,
  value: string,
): { op: string; val: string } {
  const row = CUSTOM_OPS.find((o) => o[0] === id) ?? CUSTOM_OPS[0]!;
  return { op: row[2], val: row[3](value) };
}

type FilterSubmenu =
  | { view: "list" }
  | {
      view: "custom";
      first: string;
      second: string;
      and: boolean;
      between?: boolean;
    }
  | { view: "top" };

/** The "Text / Number / Date Filters ▸" entries per column kind: a custom
 *  comparison (or two for Between), a top-10, or a dynamic filter. */
function conditionEntries(
  kind: FilterColumnValues["kind"],
): [text: string, pick: FilterSubmenu | { dynamic: string }][] {
  const custom = (first: string, between = false): FilterSubmenu => ({
    view: "custom",
    first,
    second: between ? "lessThanOrEqual" : "equal",
    and: true,
    between,
  });
  if (kind === "number")
    return [
      [CARDS.eEquals, custom("equal")],
      [CARDS.eNotEquals, custom("notEqual")],
      [CARDS.eGreater, custom("greaterThan")],
      [CARDS.eGreaterEqual, custom("greaterThanOrEqual")],
      [CARDS.eLess, custom("lessThan")],
      [CARDS.eLessEqual, custom("lessThanOrEqual")],
      [CARDS.eBetween, custom("greaterThanOrEqual", true)],
      [CARDS.eTop, { view: "top" }],
      [CARDS.eAboveAverage, { dynamic: "aboveAverage" }],
      [CARDS.eBelowAverage, { dynamic: "belowAverage" }],
      [CARDS.eCustom, custom("equal")],
    ];
  if (kind === "date")
    return [
      [CARDS.eEquals, custom("equal")],
      [CARDS.eBefore, custom("lessThan")],
      [CARDS.eAfter, custom("greaterThan")],
      [CARDS.eBetween, custom("greaterThanOrEqual", true)],
      [CARDS.tomorrow, { dynamic: "tomorrow" }],
      [CARDS.today, { dynamic: "today" }],
      [CARDS.yesterday, { dynamic: "yesterday" }],
      [CARDS.nextWeek, { dynamic: "nextWeek" }],
      [CARDS.thisWeek, { dynamic: "thisWeek" }],
      [CARDS.lastWeek, { dynamic: "lastWeek" }],
      [CARDS.nextMonth, { dynamic: "nextMonth" }],
      [CARDS.thisMonth, { dynamic: "thisMonth" }],
      [CARDS.lastMonth, { dynamic: "lastMonth" }],
      [CARDS.nextQuarter, { dynamic: "nextQuarter" }],
      [CARDS.thisQuarter, { dynamic: "thisQuarter" }],
      [CARDS.lastQuarter, { dynamic: "lastQuarter" }],
      [CARDS.nextYear, { dynamic: "nextYear" }],
      [CARDS.thisYear, { dynamic: "thisYear" }],
      [CARDS.lastYear, { dynamic: "lastYear" }],
      [CARDS.yearToDate, { dynamic: "yearToDate" }],
      [CARDS.eCustom, custom("equal")],
    ];
  return [
    [CARDS.eEquals, custom("equal")],
    [CARDS.eNotEquals, custom("notEqual")],
    [CARDS.eBegins, custom("beginsWith")],
    [CARDS.eEnds, custom("endsWith")],
    [CARDS.eContains, custom("contains")],
    [CARDS.eNotContains, custom("notContains")],
    [CARDS.eCustom, custom("equal")],
  ];
}

const SORT_TEXT: Record<FilterColumnValues["kind"], [string, string]> = {
  text: [CARDS.sortAZ, CARDS.sortZA],
  number: [CARDS.sortSmall, CARDS.sortLarge],
  date: [CARDS.sortOld, CARDS.sortNew],
};
const FILTERS_TEXT: Record<FilterColumnValues["kind"], string> = {
  text: CARDS.textFilters,
  number: CARDS.numberFilters,
  date: CARDS.dateFilters,
};

function Swatch({ color, onPick }: { color: string; onPick: () => void }) {
  return (
    <button
      type="button"
      aria-label={color}
      title={color}
      onClick={onPick}
      style={{
        width: 18,
        height: 14,
        padding: 0,
        border: "1px solid var(--pg-border, #c9c9c4)",
        background: color,
        cursor: "pointer",
      }}
    />
  );
}

const menuItem: CSSProperties = {
  textAlign: "left",
  background: "transparent",
  border: "none",
  padding: "2px 4px",
  cursor: "pointer",
  font: "12px var(--font-sans, sans-serif)",
  color: "var(--pg-fg, #1a1a1a)",
};

export function FilterMenuCard({
  session,
  col,
  header,
  chrome,
}: {
  session: DataCardSession;
  col: number;
  /** The column's header text (the "Clear filter from" label). */
  header: string;
  chrome: CardChrome;
}) {
  const { t } = useStrings();
  const [values] = useState(() => session.filterValues(col));
  const [checked, setChecked] = useState<Set<string>>(
    () =>
      new Set(
        (values?.items ?? []).filter((i) => i.selected).map((i) => i.text),
      ),
  );
  const [blanks, setBlanks] = useState(values?.blanksSelected ?? true);
  const [search, setSearch] = useState("");
  const [sub, setSub] = useState<FilterSubmenu>({ view: "list" });
  const [conditionsOpen, setConditionsOpen] = useState(false);
  const [v1, setV1] = useState("");
  const [v2, setV2] = useState("");
  const [top, setTop] = useState({ top: true, n: 10, percent: false });
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    session.closeDataCard();
    chrome.done();
  };
  const apply = (criterion: FilterCriterion | null) => {
    const r = session.applyFilter(col, criterion);
    if (!r.ok) return setError(r.message);
    chrome.done();
  };
  const sort = (key: Omit<SortKey, "index">) => {
    const r = session.sortFilterColumn(col, key);
    if (!r.ok) return setError(r.message);
    chrome.done();
  };
  if (!values) {
    return (
      <Card
        label={t(CARDS.filter)}
        testId="sheet-filter-menu"
        chrome={chrome}
        onCancel={close}
      >
        <span style={muted}>{t(CARDS.noFilter)}</span>
      </Card>
    );
  }
  const kind = values.kind;
  const items = values.items;
  const q = search.trim().toLowerCase();
  const shown = q
    ? items.filter((i) => i.text.toLowerCase().includes(q))
    : items;
  const allOn =
    shown.every((i) => checked.has(i.text)) &&
    (q !== "" || values.blanks === 0 || blanks);
  const okList = () => {
    // Searching keeps only the matches that are ticked (as Excel does).
    const keep = q
      ? shown.filter((i) => checked.has(i.text))
      : items.filter((i) => checked.has(i.text));
    const everything =
      !q && keep.length === items.length && (values.blanks === 0 || blanks);
    if (everything) return apply(null);
    apply({
      kind: "values",
      values: keep.map((i) => i.text),
      blanks: q ? false : blanks,
    });
  };
  const okCustom = () => {
    if (sub.view !== "custom") return;
    const conditions = [customCondition(sub.first, v1)];
    if (v2.trim() !== "") conditions.push(customCondition(sub.second, v2));
    apply({ kind: "custom", and: sub.and, conditions });
  };
  const okTop = () =>
    apply({ kind: "top", n: top.n, percent: top.percent, top: top.top });

  if (sub.view === "custom") {
    const opSelect = (
      value: string,
      onChange: (v: string) => void,
      testId: string,
    ) => (
      <FieldSelect
        data-testid={testId}
        value={value}
        style={field}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        {CUSTOM_OPS.filter(
          ([id]) =>
            kind === "text" ||
            ![
              "beginsWith",
              "notBeginsWith",
              "endsWith",
              "notEndsWith",
              "contains",
              "notContains",
            ].includes(id),
        ).map(([id, text]) => (
          <option key={id} value={id}>
            {t(text)}
          </option>
        ))}
      </FieldSelect>
    );
    return (
      <Card
        label={t(CARDS.customFilter)}
        testId="sheet-filter-custom"
        chrome={chrome}
        onCancel={() => setSub({ view: "list" })}
        onSubmit={okCustom}
      >
        <span style={muted}>
          {t(CARDS.showRows, { column: header || t(CARDS.theColumn) })}
        </span>
        <div style={group}>
          {opSelect(
            sub.first,
            (first) => setSub({ ...sub, first }),
            "sheet-filter-op1",
          )}
          <input
            data-testid="sheet-filter-value1"
            value={v1}
            style={{ ...field, flex: 1 }}
            onChange={(e) => setV1(e.currentTarget.value)}
          />
        </div>
        <div role="radiogroup" aria-label={t(CARDS.combine)} style={group}>
          <label>
            <input
              type="radio"
              checked={sub.and}
              onChange={() => setSub({ ...sub, and: true })}
            />{" "}
            {t(CARDS.and)}
          </label>
          <label>
            <input
              type="radio"
              checked={!sub.and}
              onChange={() => setSub({ ...sub, and: false })}
            />{" "}
            {t(CARDS.or)}
          </label>
        </div>
        <div style={group}>
          {opSelect(
            sub.second,
            (second) => setSub({ ...sub, second }),
            "sheet-filter-op2",
          )}
          <input
            data-testid="sheet-filter-value2"
            value={v2}
            style={{ ...field, flex: 1 }}
            onChange={(e) => setV2(e.currentTarget.value)}
          />
        </div>
        <span style={muted}>{t(CARDS.wildcards)}</span>
        {error ? (
          <span role="alert" style={{ color: "#b42318" }}>
            {error}
          </span>
        ) : null}
        <Buttons>
          <button
            type="button"
            style={chrome.button}
            onClick={() => setSub({ view: "list" })}
          >
            {t(CARDS.cancel)}
          </button>
          <button
            type="button"
            data-testid="sheet-filter-custom-ok"
            style={chrome.button}
            onClick={okCustom}
          >
            {t(CARDS.apply)}
          </button>
        </Buttons>
      </Card>
    );
  }

  if (sub.view === "top") {
    return (
      <Card
        label={t(CARDS.topFilter)}
        testId="sheet-filter-top"
        chrome={chrome}
        onCancel={() => setSub({ view: "list" })}
        onSubmit={okTop}
      >
        <div style={group}>
          <FieldSelect
            aria-label={t(CARDS.topOrBottom)}
            value={top.top ? "top" : "bottom"}
            style={field}
            onChange={(e) =>
              setTop({ ...top, top: e.currentTarget.value === "top" })
            }
          >
            <option value="top">{t(CARDS.top)}</option>
            <option value="bottom">{t(CARDS.bottom)}</option>
          </FieldSelect>
          <span
            data-testid="sheet-filter-top-n"
            style={{ display: "inline-flex" }}
          >
            <chrome.NumericField
              value={top.n}
              min={1}
              step={1}
              precision={0}
              ariaLabel={t(CARDS.count)}
              onCommit={(v) =>
                setTop({ ...top, n: Math.max(1, Math.round(v)) })
              }
            />
          </span>
          <FieldSelect
            aria-label={t(CARDS.itemsOrPercent)}
            value={top.percent ? "percent" : "items"}
            style={field}
            onChange={(e) =>
              setTop({ ...top, percent: e.currentTarget.value === "percent" })
            }
          >
            <option value="items">{t(CARDS.items)}</option>
            <option value="percent">{t(CARDS.percent)}</option>
          </FieldSelect>
        </div>
        {error ? (
          <span role="alert" style={{ color: "#b42318" }}>
            {error}
          </span>
        ) : null}
        <Buttons>
          <button
            type="button"
            style={chrome.button}
            onClick={() => setSub({ view: "list" })}
          >
            {t(CARDS.cancel)}
          </button>
          <button
            type="button"
            data-testid="sheet-filter-top-ok"
            style={chrome.button}
            onClick={okTop}
          >
            {t(CARDS.apply)}
          </button>
        </Buttons>
      </Card>
    );
  }

  const [asc, desc] = SORT_TEXT[kind];
  return (
    <Card
      label={header ? t(CARDS.filterOf, { column: header }) : t(CARDS.filter)}
      testId="sheet-filter-menu"
      chrome={chrome}
      onCancel={close}
      onSubmit={okList}
      minWidth={260}
    >
      <div style={{ ...column, gap: 0 }}>
        <button
          type="button"
          data-testid="sheet-filter-sort-asc"
          style={menuItem}
          onClick={() => sort({ descending: false })}
        >
          {t(asc)}
        </button>
        <button
          type="button"
          data-testid="sheet-filter-sort-desc"
          style={menuItem}
          onClick={() => sort({ descending: true })}
        >
          {t(desc)}
        </button>
        {values.fillColors.length > 0 || values.fontColors.length > 0 ? (
          <div style={{ ...group, padding: "2px 4px" }}>
            <span>{t(CARDS.sortByColor)}</span>
            {values.fillColors.map((c) => (
              <Swatch
                key={`sf${c}`}
                color={c}
                onPick={() => sort({ sortBy: "cellColor", color: c })}
              />
            ))}
            {values.fontColors.map((c) => (
              <Swatch
                key={`st${c}`}
                color={c}
                onPick={() => sort({ sortBy: "fontColor", color: c })}
              />
            ))}
          </div>
        ) : null}
        <hr
          style={{
            width: "100%",
            border: "none",
            borderTop: "1px solid var(--pg-border, #c9c9c4)",
          }}
        />
        <button
          type="button"
          data-testid="sheet-filter-clear"
          style={{ ...menuItem, ...(values.criterion ? null : muted) }}
          disabled={!values.criterion}
          onClick={() => apply(null)}
        >
          {t(CARDS.clearFilter, { column: header || t(CARDS.column) })}
        </button>
        {values.fillColors.length > 0 || values.fontColors.length > 0 ? (
          <div style={{ ...group, padding: "2px 4px" }}>
            <span>{t(CARDS.filterByColor)}</span>
            {values.fillColors.map((c) => (
              <Swatch
                key={`ff${c}`}
                color={c}
                onPick={() =>
                  apply({ kind: "color", color: c, cellColor: true })
                }
              />
            ))}
            {values.fontColors.map((c) => (
              <Swatch
                key={`ft${c}`}
                color={c}
                onPick={() =>
                  apply({ kind: "color", color: c, cellColor: false })
                }
              />
            ))}
          </div>
        ) : null}
        <button
          type="button"
          data-testid="sheet-filter-conditions"
          aria-expanded={conditionsOpen}
          style={menuItem}
          onClick={() => setConditionsOpen(!conditionsOpen)}
        >
          {t(FILTERS_TEXT[kind])} {conditionsOpen ? "▾" : "▸"}
        </button>
        {conditionsOpen ? (
          <div style={{ ...column, gap: 0, paddingLeft: 12 }}>
            {conditionEntries(kind).map(([text, pick]) => (
              <button
                key={text}
                type="button"
                style={menuItem}
                onClick={() => {
                  if ("dynamic" in pick)
                    apply({ kind: "dynamic", type: pick.dynamic });
                  else setSub(pick);
                }}
              >
                {t(text)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <input
        data-testid="sheet-filter-search"
        type="search"
        placeholder={t(CARDS.search)}
        value={search}
        style={field}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />
      <div
        role="group"
        aria-label={t(CARDS.values)}
        style={{
          ...column,
          gap: 2,
          maxHeight: 180,
          overflowY: "auto",
          border: "1px solid var(--pg-border, #c9c9c4)",
          borderRadius: 4,
          padding: 4,
        }}
      >
        <Checkbox
          label={t(q ? CARDS.selectAllFound : CARDS.selectAll)}
          checked={allOn}
          onChange={(on) => {
            const next = new Set(checked);
            for (const i of shown) {
              if (on) next.add(i.text);
              else next.delete(i.text);
            }
            setChecked(next);
            if (!q) setBlanks(on);
          }}
          inputProps={{ "data-testid": "sheet-filter-all" }}
        />
        {shown.map((i) => (
          <Checkbox
            key={i.text}
            label={
              <>
                {i.text === "" ? t(CARDS.emptyText) : i.text}
                <span style={muted}> ({i.count})</span>
              </>
            }
            checked={checked.has(i.text)}
            onChange={(on) => {
              const next = new Set(checked);
              if (on) next.add(i.text);
              else next.delete(i.text);
              setChecked(next);
            }}
            inputProps={{ "data-testid": "sheet-filter-item" }}
          />
        ))}
        {values.blanks > 0 && !q ? (
          <Checkbox
            label={t(CARDS.blanks)}
            checked={blanks}
            onChange={setBlanks}
            inputProps={{ "data-testid": "sheet-filter-blanks" }}
          />
        ) : null}
      </div>
      {error ? (
        <span role="alert" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
      <Buttons>
        <button type="button" style={chrome.button} onClick={close}>
          {t(CARDS.cancel)}
        </button>
        <button
          type="button"
          data-testid="sheet-filter-ok"
          style={chrome.button}
          onClick={okList}
        >
          {t(CARDS.apply)}
        </button>
      </Buttons>
    </Card>
  );
}

// ── sort ──────────────────────────────────────────────────────────────

interface SortLevel {
  index: number;
  sortBy: "value" | "cellColor" | "fontColor";
  order: "asc" | "desc" | "custom";
  color: string;
  customList: string;
}

const newLevel = (index = 0): SortLevel => ({
  index,
  sortBy: "value",
  order: "asc",
  color: "#ffff00",
  customList: "",
});

/** The card's levels as the engine's keys. */
export function sortKeysOf(levels: readonly SortLevel[]): SortKey[] {
  return levels.map((l) => {
    const key: SortKey = { index: l.index, descending: l.order === "desc" };
    if (l.sortBy !== "value") {
      key.sortBy = l.sortBy;
      key.color = l.color;
    } else if (l.order === "custom") {
      key.descending = false;
      key.customList = l.customList
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== "");
    }
    return key;
  });
}

export function SortCard({
  session,
  chrome,
}: {
  session: DataCardSession;
  chrome: CardChrome;
}) {
  const { t } = useStrings();
  const [info] = useState(() => session.sortDialogInfo());
  const [levels, setLevels] = useState<SortLevel[]>(() => [newLevel()]);
  const [selected, setSelected] = useState(0);
  const [hasHeader, setHasHeader] = useState(info?.hasHeader ?? false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [leftToRight, setLeftToRight] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = () => {
    session.closeDataCard();
    chrome.done();
  };
  if (!info) {
    return (
      <Card
        label={t(CARDS.sort)}
        testId="sheet-sort-card"
        chrome={chrome}
        onCancel={cancel}
      >
        <span style={muted}>{t(CARDS.selectData)}</span>
      </Card>
    );
  }
  const rect = parseA1Range(info.range);
  const keyChoices: { index: number; label: string }[] = leftToRight
    ? Array.from(
        { length: rect ? Math.min(rect.bottom - rect.top + 1, 256) : 0 },
        (_, i) => ({
          index: i,
          label: t(CARDS.rowN, { n: String((rect?.top ?? 0) + i + 1) }),
        }),
      )
    : info.columns.map((c) => ({
        index: c.index,
        label: hasHeader && c.header ? c.header : c.label,
      }));
  const update = (i: number, patch: Partial<SortLevel>) =>
    setLevels(levels.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const ok = () => {
    const r = session.sortWith(
      {
        keys: sortKeysOf(levels),
        hasHeader: leftToRight ? false : hasHeader,
        leftToRight,
        caseSensitive,
      },
      info.range,
    );
    if (!r.ok) return setError(r.message);
    session.closeDataCard();
    chrome.done();
  };
  return (
    <Card
      label={t(CARDS.sort)}
      testId="sheet-sort-card"
      chrome={chrome}
      onCancel={cancel}
      onSubmit={ok}
      minWidth={460}
    >
      <div style={{ ...group, justifyContent: "space-between" }}>
        <span style={group}>
          <button
            type="button"
            data-testid="sheet-sort-add"
            style={chrome.button}
            disabled={levels.length >= 64}
            onClick={() => {
              setLevels([...levels, newLevel()]);
              setSelected(levels.length);
            }}
          >
            + {t(CARDS.addLevel)}
          </button>
          <button
            type="button"
            data-testid="sheet-sort-delete"
            style={chrome.button}
            disabled={levels.length <= 1}
            onClick={() => {
              setLevels(levels.filter((_, j) => j !== selected));
              setSelected(Math.max(0, selected - 1));
            }}
          >
            {t(CARDS.deleteLevel)}
          </button>
          <button
            type="button"
            data-testid="sheet-sort-copy"
            style={chrome.button}
            onClick={() => {
              const copy = { ...levels[selected]! };
              setLevels([
                ...levels.slice(0, selected + 1),
                copy,
                ...levels.slice(selected + 1),
              ]);
              setSelected(selected + 1);
            }}
          >
            {t(CARDS.copyLevel)}
          </button>
        </span>
        <Checkbox
          label={t(CARDS.hasHeaders)}
          checked={hasHeader && !leftToRight}
          disabled={leftToRight}
          onChange={setHasHeader}
          inputProps={{ "data-testid": "sheet-sort-header" }}
        />
      </div>
      <span style={muted}>{info.range}</span>
      <div style={column}>
        {levels.map((l, i) => (
          <div
            key={i}
            data-testid="sheet-sort-level"
            aria-selected={i === selected}
            style={{
              ...group,
              padding: 2,
              borderRadius: 4,
              background:
                i === selected ? "var(--pg-accent-bg, #e6eefc)" : "transparent",
            }}
            onFocus={() => setSelected(i)}
            onClick={() => setSelected(i)}
          >
            <span style={{ minWidth: 52 }}>
              {t(i === 0 ? CARDS.sortBy : CARDS.thenBy)}
            </span>
            <FieldSelect
              aria-label={t(CARDS.key)}
              data-testid="sheet-sort-key"
              value={l.index}
              style={field}
              onChange={(e) =>
                update(i, { index: Number(e.currentTarget.value) })
              }
            >
              {keyChoices.map((c) => (
                <option key={c.index} value={c.index}>
                  {c.label}
                </option>
              ))}
            </FieldSelect>
            <FieldSelect
              aria-label={t(CARDS.sortOn)}
              data-testid="sheet-sort-on"
              value={l.sortBy}
              style={field}
              onChange={(e) =>
                update(i, {
                  sortBy: e.currentTarget.value as SortLevel["sortBy"],
                  order: "asc",
                })
              }
            >
              <option value="value">{t(CARDS.cellValues)}</option>
              <option value="cellColor">{t(CARDS.cellColor)}</option>
              <option value="fontColor">{t(CARDS.fontColor)}</option>
            </FieldSelect>
            {l.sortBy === "value" ? (
              <FieldSelect
                aria-label={t(CARDS.order)}
                data-testid="sheet-sort-order"
                value={l.order}
                style={field}
                onChange={(e) =>
                  update(i, {
                    order: e.currentTarget.value as SortLevel["order"],
                  })
                }
              >
                <option value="asc">{t(CARDS.aToZ)}</option>
                <option value="desc">{t(CARDS.zToA)}</option>
                <option value="custom">{t(CARDS.customListOption)}</option>
              </FieldSelect>
            ) : (
              <>
                <ColorInput
                  compact
                  ariaLabel={t(CARDS.color)}
                  value={l.color}
                  onChange={(hex) => update(i, { color: hex })}
                />
                <FieldSelect
                  aria-label={t(CARDS.position)}
                  value={l.order === "desc" ? "desc" : "asc"}
                  style={field}
                  onChange={(e) =>
                    update(i, {
                      order: e.currentTarget.value as SortLevel["order"],
                    })
                  }
                >
                  <option value="asc">{t(CARDS.onTop)}</option>
                  <option value="desc">{t(CARDS.onBottom)}</option>
                </FieldSelect>
              </>
            )}
            {l.sortBy === "value" && l.order === "custom" ? (
              <input
                aria-label={t(CARDS.customList)}
                data-testid="sheet-sort-custom-list"
                placeholder={t(CARDS.customListExample)}
                value={l.customList}
                style={{ ...field, flex: 1 }}
                onChange={(e) =>
                  update(i, { customList: e.currentTarget.value })
                }
              />
            ) : null}
          </div>
        ))}
      </div>
      <div style={group}>
        <Checkbox
          label={t(CARDS.caseSensitive)}
          checked={caseSensitive}
          onChange={setCaseSensitive}
        />
        <label style={group}>
          {t(CARDS.orientation)}
          <FieldSelect
            aria-label={t(CARDS.orientation)}
            value={leftToRight ? "ltr" : "ttb"}
            style={field}
            onChange={(e) => {
              setLeftToRight(e.currentTarget.value === "ltr");
              setLevels(levels.map((l) => ({ ...l, index: 0 })));
            }}
          >
            <option value="ttb">{t(CARDS.topToBottom)}</option>
            <option value="ltr">{t(CARDS.leftToRight)}</option>
          </FieldSelect>
        </label>
      </div>
      {error ? (
        <span role="alert" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
      <Buttons>
        <button type="button" style={chrome.button} onClick={cancel}>
          {t(CARDS.cancel)}
        </button>
        <button
          type="button"
          data-testid="sheet-sort-ok"
          style={chrome.button}
          onClick={ok}
        >
          {t(CARDS.sort)}
        </button>
      </Buttons>
    </Card>
  );
}

// ── Goal Seek ─────────────────────────────────────────────────────────

/** The selection's reference, re-read on every session change (a click in
 *  the grid while a reference field is focused fills it in). */
function useSelectionRef(session: DataCardSession): string {
  return useSyncExternalStore(
    (onChange) => {
      const sub = session.onDidChange(() => onChange());
      return () => sub.dispose();
    },
    () => {
      const a = session.activeCell();
      return a ? a1OfRange(a.row, a.col) : "";
    },
  );
}

type GoalField = "set" | "changing";

export function GoalSeekCard({
  session,
  chrome,
}: {
  session: DataCardSession;
  chrome: CardChrome;
}) {
  const { t, locale } = useStrings();
  const number = (n: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }).format(n);
  const selection = useSelectionRef(session);
  const [typed, setTyped] = useState<Record<GoalField, string>>(() => ({
    set: selection,
    changing: "",
  }));
  // The field a grid click fills: the last focused one, and the selection
  // when it got focus (a later selection is a click meant for it).
  const [picking, setPicking] = useState<{
    field: GoalField;
    base: string;
  } | null>(null);
  const [target, setTarget] = useState("");
  const [outcome, setOutcome] = useState<{
    found: boolean;
    value: number;
    result: number;
    set: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const valueOf = (f: GoalField) =>
    picking?.field === f && selection !== picking.base ? selection : typed[f];
  const cancel = () => {
    session.closeDataCard();
    chrome.done();
  };
  const run = () => {
    const set = valueOf("set");
    const r = session.goalSeek(set, Number(target), valueOf("changing"));
    if (!r.ok) return setError(r.message);
    setError(null);
    setOutcome({ found: r.found, value: r.value, result: r.result, set });
  };
  if (outcome) {
    const keep = () => {
      session.closeDataCard();
      chrome.done();
    };
    const undo = () => {
      session.undoCellEdit();
      session.closeDataCard();
      chrome.done();
    };
    return (
      <Card
        label={t(CARDS.goalStatus)}
        testId="sheet-goal-seek-status"
        chrome={chrome}
        onCancel={undo}
        onSubmit={keep}
      >
        <span>
          {t(outcome.found ? CARDS.goalFound : CARDS.goalNotFound, {
            cell: outcome.set,
          })}
        </span>
        <span>{t(CARDS.targetValue, { value: number(Number(target)) })}</span>
        <span data-testid="sheet-goal-seek-current">
          {t(CARDS.currentValue, { value: number(outcome.result) })}
        </span>
        <Buttons>
          <button
            type="button"
            data-testid="sheet-goal-seek-keep"
            style={chrome.button}
            onClick={keep}
          >
            {t(CARDS.keepResult)}
          </button>
          <button type="button" style={chrome.button} onClick={undo}>
            {t(CARDS.undoResult)}
          </button>
        </Buttons>
      </Card>
    );
  }
  const refField = (f: GoalField, label: string, testId: string) => (
    <label style={group}>
      <span style={{ minWidth: 110 }}>{label}</span>
      <input
        data-testid={testId}
        value={valueOf(f)}
        style={{ ...field, flex: 1, fontFamily: "var(--font-mono, monospace)" }}
        onFocus={() => {
          setTyped({ ...typed, [f]: valueOf(f) });
          setPicking({ field: f, base: selection });
        }}
        onChange={(e) => {
          setTyped({ ...typed, [f]: e.currentTarget.value });
          setPicking({ field: f, base: selection });
        }}
      />
    </label>
  );
  return (
    <Card
      label={t(CARDS.goalSeek)}
      testId="sheet-goal-seek"
      chrome={chrome}
      onCancel={cancel}
      onSubmit={run}
    >
      {refField("set", t(CARDS.setCell), "sheet-goal-seek-set")}
      <label style={group}>
        <span style={{ minWidth: 110 }}>{t(CARDS.toValue)}</span>
        <input
          data-testid="sheet-goal-seek-target"
          inputMode="decimal"
          value={target}
          style={{ ...field, flex: 1 }}
          onChange={(e) => setTarget(e.currentTarget.value)}
        />
      </label>
      {refField("changing", t(CARDS.changingCell), "sheet-goal-seek-changing")}
      <span style={muted}>{t(CARDS.goalHint)}</span>
      {error ? (
        <span role="alert" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
      <Buttons>
        <button type="button" style={chrome.button} onClick={cancel}>
          {t(CARDS.cancel)}
        </button>
        <button
          type="button"
          data-testid="sheet-goal-seek-ok"
          style={chrome.button}
          onClick={run}
        >
          {t(CARDS.seek)}
        </button>
      </Buttons>
    </Card>
  );
}

// ── New comment ───────────────────────────────────────────────────────

/** "New comment": the text of a thread on the active cell. OK starts it
 *  through the comments door; the workbook takes it at once (sheet ADR 528). */
export function CommentCard({
  session,
  chrome,
}: {
  session: DataCardSession;
  chrome: CardChrome;
}) {
  const { t } = useStrings();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = () => {
    session.closeDataCard();
    chrome.done();
  };
  const submit = () => {
    if (busy) return;
    if (!text.trim()) return setError(t(CARDS.enterComment));
    setBusy(true);
    void session.startCellComment(text).then((r) => {
      setBusy(false);
      if (!r.ok) return setError(r.reason);
      session.closeDataCard();
      chrome.done();
    });
  };
  return (
    <Card
      label={t(CARDS.newComment)}
      testId="sheet-comment-card"
      chrome={chrome}
      onCancel={cancel}
      onSubmit={submit}
    >
      <input
        data-testid="sheet-comment-text"
        autoFocus
        value={text}
        placeholder={t(CARDS.comment)}
        aria-label={t(CARDS.comment)}
        style={{ ...field, flex: 1 }}
        onChange={(e) => setText(e.currentTarget.value)}
      />
      {error ? (
        <span role="alert" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
      <Buttons>
        <button type="button" style={chrome.button} onClick={cancel}>
          {t(CARDS.cancel)}
        </button>
        <button
          type="button"
          data-testid="sheet-comment-ok"
          style={chrome.button}
          disabled={busy}
          onClick={submit}
        >
          {t(CARDS.addComment)}
        </button>
      </Buttons>
    </Card>
  );
}

/** The card the session has open (the alert first), under the bar. */
export function DataCards({
  session,
  chrome,
  card,
  alert,
  filterHeader,
}: {
  session: DataCardSession;
  chrome: CardChrome;
  card: ReturnType<DataToolsApi["dataCard"]>;
  alert: ReturnType<DataToolsApi["entryAlert"]>;
  filterHeader: string;
}) {
  if (alert)
    return (
      <EntryAlertCard
        key={JSON.stringify(alert)}
        session={session}
        chrome={chrome}
      />
    );
  if (!card) return null;
  switch (card.kind) {
    case "validation":
      return <ValidationCard session={session} chrome={chrome} />;
    case "filter":
      return (
        <FilterMenuCard
          key={card.col}
          session={session}
          col={card.col}
          header={filterHeader}
          chrome={chrome}
        />
      );
    case "sort":
      return <SortCard session={session} chrome={chrome} />;
    case "goalSeek":
      return <GoalSeekCard session={session} chrome={chrome} />;
    case "comment":
      return <CommentCard session={session} chrome={chrome} />;
  }
}
