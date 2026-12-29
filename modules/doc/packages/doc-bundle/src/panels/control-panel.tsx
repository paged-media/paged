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

// Doc ADR 614 (content controls) — the Content control panel: the control
// at the caret, and what changes it. A checkbox toggles, a drop-down or a
// combo box chooses an item (a combo box also takes text), a date takes a
// date, a text control a text. Each change is one engine mutation, one
// undo step (engine ADR 1052).
//
// Direct Layout 26.05: the panel says what the control is and whether it
// takes an edit (a locked control says so and takes none); a choice is a
// replacement picked first and applied with Apply choice, so an imported
// value the list does not hold is shown as itself ("Choose a value", never
// the first item) and stays until a replacement is applied; and the arrow
// keys visit the story's other controls.

import type { PanelProps } from "@paged-media/plugin-api";
import { Checkbox, FieldSelect } from "@paged-media/panel-kit";
import { t as tActive, useStrings } from "@paged-media/strings";
import * as React from "react";

import { CONTROL, WORD } from "../messages.js";
import type {
  ControlAction,
  ControlAtCaret,
  ControlInfo,
  ControlStore,
} from "../word/controls.js";
import type { PanelDescriptor } from "./outline-panel.js";

const box: React.CSSProperties = {
  display: "grid",
  gap: 8,
  fontSize: "var(--dock-text, 14px)",
};
const row: React.CSSProperties = { display: "flex", gap: 6 };
const pair: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 2fr) minmax(0, 3fr)",
  gap: 6,
  fontSize: "var(--dock-text, 14px)",
};
const muted: React.CSSProperties = { color: "var(--pg-muted-fg)" };
const warn: React.CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text, 14px)",
  color: "var(--pg-warning-fg, var(--status-review))",
};

/** The message naming a control's kind. */
const KIND: Record<string, string> = {
  dropDown: CONTROL.kindDropDown,
  comboBox: CONTROL.kindComboBox,
  checkbox: CONTROL.kindCheckbox,
  date: CONTROL.kindDate,
  plainText: CONTROL.kindPlainText,
  richText: CONTROL.kindRichText,
};

/** A control whose content takes no edit (Word's content lock). */
export function isLocked(c: ControlInfo): boolean {
  return c.lock === "contentLocked" || c.lock === "sdtContentLocked";
}

/** The list item a choice control's value is, or -1 when the list does not
 *  hold it (an imported value: shown as itself, never as the first item). */
export function matchedItem(at: ControlAtCaret): number {
  const items = at.control.items ?? [];
  if (at.control.value != null)
    return items.findIndex((i) => i.value === at.control.value);
  return items.findIndex((i) => i.display === at.text);
}

/** The visit to the story's previous or next control, when the host can. */
export type ControlVisit = (dir: 1 | -1) => Promise<boolean>;

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={pair}>
      <span style={muted}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Choice({
  at,
  locked,
  run,
}: {
  at: ControlAtCaret;
  locked: boolean;
  run: (a: ControlAction) => void;
}) {
  const { t } = useStrings();
  const items = at.control.items ?? [];
  const matched = matchedItem(at);
  // The replacement picked, applied only with Apply choice: "" is none.
  const [pick, setPick] = React.useState(matched < 0 ? "" : String(matched));
  const valid = pick !== "" && Number(pick) !== matched;
  return (
    <>
      <Row
        label={t(CONTROL.importedValue)}
        value={<span data-doc-control-imported="">{at.text}</span>}
      />
      {matched < 0 && (
        <p role="status" style={warn} data-doc-control-missing="">
          {t(CONTROL.missing, { value: at.text })}
        </p>
      )}
      <label style={pair}>
        <span style={muted}>{t(CONTROL.replacement)}</span>
        <FieldSelect
          value={pick}
          disabled={locked}
          onChange={(e) => setPick(e.target.value)}
          data-doc-control-input="choose"
        >
          <option value="">{t(CONTROL.chooseValue)}</option>
          {items.map((item, i) => (
            <option key={`${i}-${item.value}`} value={String(i)}>
              {item.display}
            </option>
          ))}
        </FieldSelect>
      </label>
      <Row
        label={t(CONTROL.availableValues)}
        value={t(CONTROL.options, { count: items.length })}
      />
      <div className="pg-row">
        <button
          type="button"
          onClick={() => setPick(matched < 0 ? "" : String(matched))}
          data-doc-control-action="keep"
        >
          {t(CONTROL.keepOriginal)}
        </button>
        <button
          type="button"
          disabled={locked || !valid}
          onClick={() => valid && run({ kind: "choose", index: Number(pick) })}
          data-doc-control-action="apply"
        >
          {t(CONTROL.applyChoice)}
        </button>
      </div>
    </>
  );
}

function Editor({
  at,
  act,
}: {
  at: ControlAtCaret;
  act: (a: ControlAction) => Promise<boolean>;
}) {
  const { t } = useStrings();
  const c = at.control;
  const [text, setText] = React.useState(c.showingPlaceholder ? "" : at.text);
  const [refused, setRefused] = React.useState(false);
  const locked = isLocked(c);
  // A locked control takes no change, whatever reaches here.
  const run = (a: ControlAction) => {
    if (locked) return;
    void act(a).then((ok) => setRefused(!ok));
  };
  return (
    <div style={box} data-doc-control={c.kind} data-doc-control-id={c.id}>
      <strong>{t(KIND[c.kind] ?? WORD.controlTitle)}</strong>
      <Row label={t(CONTROL.control)} value={c.alias || c.tag || c.id} />
      <Row
        label={t(CONTROL.editing)}
        value={
          <span data-doc-control-lock={locked ? "locked" : "unlocked"}>
            {t(locked ? CONTROL.locked : CONTROL.unlocked)}
          </span>
        }
      />
      {locked && (
        <p className="pg-panel-note" data-doc-control-locked="">
          {t(WORD.controlLocked)}
        </p>
      )}
      {c.kind === "checkbox" && (
        <Checkbox
          label={t(WORD.controlChecked)}
          checked={c.checked === true}
          disabled={locked}
          onChange={() => run({ kind: "toggle" })}
          labelProps={{ style: row }}
          inputProps={{ "data-doc-control-input": "checkbox" }}
        />
      )}
      {(c.kind === "dropDown" || c.kind === "comboBox") && (
        <Choice at={at} locked={locked} run={run} />
      )}
      {c.kind === "date" && (
        <input
          type="date"
          aria-label={t(WORD.controlDate)}
          value={c.value ?? ""}
          disabled={locked}
          onChange={(e) =>
            e.target.value && run({ kind: "set", value: e.target.value })
          }
          data-doc-control-input="date"
        />
      )}
      {(c.kind === "plainText" ||
        c.kind === "richText" ||
        c.kind === "comboBox") && (
        <div className="pg-row">
          <input
            aria-label={t(WORD.controlText)}
            value={text}
            disabled={locked}
            onChange={(e) => setText(e.target.value)}
            data-doc-control-input="text"
          />
          <button
            type="button"
            disabled={locked}
            onClick={() => run({ kind: "set", value: text })}
            data-doc-control-action="set"
          >
            {t(WORD.controlSet)}
          </button>
        </div>
      )}
      {refused && (
        <p className="pg-panel-note" data-doc-control-refused="">
          {t(WORD.refRefused)}
        </p>
      )}
    </div>
  );
}

/** Previous / next control: buttons and the arrow keys on the panel. */
function Visit({ visit }: { visit: ControlVisit }) {
  const { t } = useStrings();
  const [none, setNone] = React.useState(false);
  const go = (dir: 1 | -1) => void visit(dir).then((ok) => setNone(!ok));
  return (
    <div style={{ ...box, paddingTop: 0 }}>
      <div className="pg-row">
        <button
          type="button"
          onClick={() => go(-1)}
          data-doc-control-visit="previous"
        >
          {t(CONTROL.previous)}
        </button>
        <button
          type="button"
          onClick={() => go(1)}
          data-doc-control-visit="next"
        >
          {t(CONTROL.next)}
        </button>
      </div>
      <p className="pg-panel-note">{t(CONTROL.visitHint)}</p>
      {none && (
        <p className="pg-panel-note" role="status">
          {t(CONTROL.noOther)}
        </p>
      )}
    </div>
  );
}

export function makeControlPanel(
  store: ControlStore,
  act: (at: ControlAtCaret, a: ControlAction) => Promise<boolean>,
  visit?: ControlVisit,
): PanelDescriptor {
  const Component: React.FC<PanelProps> = () => {
    const at = React.useSyncExternalStore(store.subscribe, store.get);
    const { t } = useStrings();
    // The arrow keys visit the neighbours, except inside a field or a list
    // (where they move the caret or the choice).
    const onKeyDown = (e: React.KeyboardEvent) => {
      if (!visit || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      e.preventDefault();
      void visit(e.key === "ArrowDown" ? 1 : -1);
    };
    return (
      <div
        className="pg-panel-body"
        data-doc-panel="control"
        onKeyDown={onKeyDown}
      >
        {at ? (
          // Keyed so a new control (or a new value) starts its own state.
          <Editor
            key={`${at.control.id}/${at.text}/${String(at.control.value)}/${String(at.control.showingPlaceholder)}`}
            at={at}
            act={(a) => act(at, a)}
          />
        ) : (
          <p className="pg-panel-note">{t(WORD.controlNone)}</p>
        )}
        {visit && <Visit visit={visit} />}
      </div>
    );
  };
  return {
    title: tActive(WORD.controlTitle),
    component: Component,
    defaultDock: "right",
    icon: "panel-outline",
  };
}
