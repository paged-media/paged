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
// Editor ADR 1245 — the binding inspector's form for what a binding reads:
// a field, rules (first match wins, else a value), a map of the field's
// values, or an expression. The first three compile to an expression with
// the shell's bind popover's compiler (helpers' `bind-expr.ts`, editor ADR
// 292), so both write the same expression for the same choice.

import { useId, useState, type CSSProperties, type ReactElement } from "react";
import {
  compileMap,
  compileRules,
  fieldRef,
  type BindMapEntry,
  type BindRule,
  type CompileResult,
  type RuleOp,
} from "@paged-media/helpers";
import {
  FieldSelect,
  space,
  status as statusColor,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { INSPECTOR as M } from "../messages";

export type BindFormMode = "field" | "rules" | "map" | "expression";

const OPS: readonly RuleOp[] = [
  "=",
  "<>",
  "<",
  "<=",
  ">",
  ">=",
  "contains",
  "blank",
];

/** The expression a form's state stands for. */
export function compiled(
  mode: BindFormMode,
  s: {
    field: string;
    rules: readonly BindRule[];
    entries: readonly BindMapEntry[];
    otherwise: string;
    expr: string;
  },
): CompileResult {
  switch (mode) {
    case "field": {
      const f = fieldRef(s.field);
      return f ? { expr: f } : { error: `"${s.field}" is not a field name` };
    }
    case "rules":
      return compileRules(s.rules, s.otherwise);
    case "map":
      return compileMap(s.field, s.entries, s.otherwise);
    case "expression":
      return s.expr.trim() ? { expr: s.expr.trim() } : { error: "empty" };
  }
}

export function BindForm({
  expr,
  fields,
  expressionOnly = false,
  onApply,
}: {
  /** The binding's expression now. */
  expr: string;
  /** The query's fields. */
  fields: readonly string[];
  /** A rule's condition: an expression only. */
  expressionOnly?: boolean;
  onApply(expr: string): void;
}): ReactElement {
  const { t } = useStrings();
  const name = useId();
  const [mode, setMode] = useState<BindFormMode>(
    !expressionOnly && fieldRef(expr) && fields.includes(expr)
      ? "field"
      : "expression",
  );
  const first = fields[0] ?? "";
  const [field, setField] = useState(fields.includes(expr) ? expr : first);
  const [rules, setRules] = useState<BindRule[]>([
    { field: first, op: "=", value: "", result: "" },
  ]);
  const [entries, setEntries] = useState<BindMapEntry[]>([
    { key: "", value: "" },
  ]);
  const [otherwise, setOtherwise] = useState("");
  const [text, setText] = useState(expr);
  const out = compiled(mode, {
    field,
    rules,
    entries,
    otherwise,
    expr: text,
  });
  const setRule = (i: number, patch: Partial<BindRule>) =>
    setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setEntry = (i: number, patch: Partial<BindMapEntry>) =>
    setEntries(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const fieldSelect = (
    value: string,
    onChange: (v: string) => void,
    label: string,
  ) => (
    <FieldSelect
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {fields.map((f) => (
        <option key={f} value={f} disabled={!fieldRef(f)}>
          {f}
        </option>
      ))}
    </FieldSelect>
  );
  return (
    <div style={col} data-data-bind-form={mode}>
      {!expressionOnly && (
        <div role="radiogroup" aria-label={t(M.bindWith)} className="pg-row">
          {(["field", "rules", "map", "expression"] as const).map((m) => (
            <label key={m} className="pg-row">
              <input
                type="radio"
                name={name}
                data-data-bind-mode={m}
                checked={mode === m}
                onChange={() => setMode(m)}
              />
              {t(
                m === "field"
                  ? M.modeField
                  : m === "rules"
                    ? M.modeRules
                    : m === "map"
                      ? M.modeMap
                      : M.modeExpression,
              )}
            </label>
          ))}
        </div>
      )}
      {mode === "field" && fieldSelect(field, setField, t(M.field))}
      {mode === "rules" && (
        <>
          {rules.map((r, i) => (
            <div key={i} className="pg-row" data-data-bind-rule={i}>
              {t(M.when)}
              {fieldSelect(
                r.field,
                (v) => setRule(i, { field: v }),
                t(M.field),
              )}
              <FieldSelect
                aria-label={t(M.op)}
                value={r.op}
                onChange={(e) => setRule(i, { op: e.target.value as RuleOp })}
              >
                {OPS.map((op) => (
                  <option key={op} value={op}>
                    {op === "contains"
                      ? t(M.opContains)
                      : op === "blank"
                        ? t(M.opBlank)
                        : op}
                  </option>
                ))}
              </FieldSelect>
              {r.op !== "blank" && (
                <input
                  aria-label={t(M.ruleValue)}
                  value={r.value}
                  onChange={(e) => setRule(i, { value: e.target.value })}
                  className="pg-input"
                  style={{ width: 80, minWidth: 0 }}
                />
              )}
              {t(M.then)}
              <input
                aria-label={t(M.ruleResult)}
                value={r.result}
                onChange={(e) => setRule(i, { result: e.target.value })}
                className="pg-input"
                style={{ width: 80, minWidth: 0 }}
              />
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setRules([
                ...rules,
                { field: first, op: "=", value: "", result: "" },
              ])
            }
          >
            {t(M.addRule)}
          </button>
        </>
      )}
      {mode === "map" && (
        <>
          {fieldSelect(field, setField, t(M.field))}
          {entries.map((e, i) => (
            <div key={i} className="pg-row" data-data-bind-entry={i}>
              <input
                aria-label={t(M.mapKey)}
                value={e.key}
                onChange={(ev) => setEntry(i, { key: ev.target.value })}
                className="pg-input"
                style={{ width: 80, minWidth: 0 }}
              />
              →
              <input
                aria-label={t(M.mapValue)}
                value={e.value}
                onChange={(ev) => setEntry(i, { value: ev.target.value })}
                className="pg-input"
                style={{ width: 80, minWidth: 0 }}
              />
            </div>
          ))}
          <button
            type="button"
            onClick={() => setEntries([...entries, { key: "", value: "" }])}
          >
            {t(M.addEntry)}
          </button>
        </>
      )}
      {(mode === "rules" || mode === "map") && (
        <label className="pg-field">
          <span className="pg-field-name">{t(M.otherwise)}</span>
          <input
            data-data-bind-otherwise
            value={otherwise}
            onChange={(e) => setOtherwise(e.target.value)}
            className="pg-input"
            style={{ width: 80, minWidth: 0 }}
          />
        </label>
      )}
      {mode === "expression" && (
        <input
          data-data-inspected-expr
          aria-label={t(M.expr)}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="pg-input font-mono"
          style={{ minWidth: 0 }}
        />
      )}
      <div className="pg-row">
        <code
          style={{
            fontSize: "var(--dock-text-2, 13px)",
            wordBreak: "break-all",
          }}
          data-data-bind-compiled
        >
          {"expr" in out ? out.expr : ""}
        </code>
        {"error" in out && out.error !== "empty" && (
          <span
            style={{
              fontSize: "var(--dock-text, 14px)",
              color: statusColor.error,
            }}
            role="alert"
          >
            {out.error}
          </span>
        )}
        <button
          type="button"
          data-data-inspected-apply
          disabled={!("expr" in out) || out.expr === expr}
          onClick={() => "expr" in out && onApply(out.expr)}
        >
          {t(M.apply)}
        </button>
      </div>
    </div>
  );
}

const col: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
};
