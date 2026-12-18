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

// ADR 323 — options panels for the document's named objects, as
// schema-driven forms over their object-model addresses:
//
//   · Text Variables   `textVariable:<id>`  the variable's definition;
//   · Section Options  `section:<id>`       prefix, numbering style, start;
//   · Guides           `guide:<id>`         position.
//
// (Swatch options and Color group options are drawers of the Swatches
// browser now: panels/color/swatch-definition.tsx and
// color-group-drawer.tsx, Direct Layout 19.09 and 19.02.)
//
// Lists come from the document collections where the wire has one
// (sections) and from `host.objects.query` otherwise (text
// variables and guides are addressable but have no collection). Every
// field writes through `host.objects`, offers "Bind to data…" and shows
// the binding badge.

import { useEffect, useState, type ReactNode } from "react";

import {
  CockpitPanelHeader,
  CockpitRow,
  displayName,
  useCollection,
  useContentSelection,
  useObjectModel,
} from "@paged-media/shell";
import { FieldSelect, LoadFailed } from "@paged-media/panel-kit";
import type { GuideSummary, SpreadSummary } from "@paged-media/client";

import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { SchemaSections, type SectionSpec } from "./schema-sections";
import { sectionsIn } from "./section-strings";
import { CoreCommandButton } from "../../commands/core-command-dialog";

const M = defineMessages("app.objectOptionsPanels", {
  name: "Name",
  type: "Type",
  value: "Value",
  definition: "Definition",
  text: "Text",
  textBefore: "Text before",
  textAfter: "Text after",
  dateFormat: "Date format",
  gradient: "Gradient",
  stops: "Stops",
  colour: "Color",
  location: "Location",
  midpoint: "Midpoint",
  guide: "Guide",
  position: "Position",
  field: "Field",
  textVariables: "Text Variables",
  textVariable: "Text Variable",
  noTextVariables: "This document has no text variables.",
  sharedDefinition:
    "Changing the shared definition updates every occurrence. Placing a variable in text, and its uses and value on each page, wait for the engine.",
  new: "New…",
  delete: "Delete",
  newVariable: "New variable",
  gradientOptions: "Gradient Options",
  noGradients: "This document has no gradients.",
  newGradient: "New gradient",
  verticalGuide: "Vertical guide at {at} pt, page {page}",
  horizontalGuide: "Horizontal guide at {at} pt, page {page}",
  guides: "Guides",
  noGuides: "No ruler guides (or this engine does not list them yet).",
  textFields: "Text Fields",
  textField: "Text Field",
  noTextFields: "No text fields (Insert ▸ Field adds a placeholder).",
  loadFailed: "{what}: the document's list could not be read.",
  insert: "Insert…",
  setValue: "Set value…",
  insertAtCaret:
    "Insert places a field at a text caret. A value set here applies to the field at this position in its story.",
});

// Section titles and field labels below are message keys (`sectionsIn`).

const SELECT =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]";

/** Addresses matching a selector, refreshed on every object change, and
 *  why the last read failed (never an empty list: Direct Layout, PP). */
function useQuery(selector: string): {
  list: string[] | null;
  error: string | null;
  retry: () => void;
} {
  const model = useObjectModel();
  const [list, setList] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!model) return;
    const d = model.objects.onDidChange(() => setTick((n) => n + 1));
    return () => d.dispose();
  }, [model]);
  // No model, no objects (set while rendering, not from the effect).
  if (!model && list?.length !== 0) setList([]);
  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    void model.objects
      .query(selector)
      .then((r) => {
        if (cancelled) return;
        setList(r);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [model, selector, tick]);
  return { list, error, retry: () => setTick((n) => n + 1) };
}

/** Each address's own `name`, when it has one: the picker listed raw ids
 *  ("ua400f2") for objects whose names the document carries. */
function useObjectNames(
  list: readonly string[] | null,
  namePath: string,
): Map<string, string> {
  const model = useObjectModel();
  const [names, setNames] = useState<Map<string, string>>(new Map());
  // The addresses by value: the effect reads them back from the key, so a
  // new array with the same addresses does not run it again.
  const key = JSON.stringify(list ?? []);
  // …and again after every change to the objects: a rename keeps the list
  // and changes a name (PN-208).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!model) return;
    const d = model.objects.onDidChange(() => setTick((n) => n + 1));
    return () => d.dispose();
  }, [model]);
  // No model or no addresses, no names (set while rendering, not from the
  // effect).
  if ((!model || key === "[]") && names.size > 0) setNames(new Map());
  useEffect(() => {
    const addresses = JSON.parse(key) as string[];
    if (!model || addresses.length === 0) return;
    let cancelled = false;
    void Promise.all(addresses.map((a) => objectName(model, a, namePath))).then(
      (pairs) => {
        if (!cancelled)
          setNames(
            new Map(
              pairs.filter((p): p is readonly [string, string] => p !== null),
            ),
          );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [model, key, tick, namePath]);
  return names;
}

/** An address and its own name, or null (no name, or a refused read).
 *  Outside the hook: the compiler does not compile a conditional inside a
 *  `try` (ADR 229). */
async function objectName(
  model: NonNullable<ReturnType<typeof useObjectModel>>,
  address: string,
  namePath: string,
): Promise<readonly [string, string] | null> {
  try {
    const v = await model.objects.get(address, namePath);
    return v.kind === "value" && typeof v.value === "string" && v.value !== ""
      ? ([address, v.value] as const)
      : null;
  } catch {
    return null;
  }
}

function Picker({
  testId,
  value,
  options,
  onChange,
}: {
  testId: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange(v: string): void;
}) {
  return (
    <FieldSelect
      data-options-picker={testId}
      className={SELECT}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </FieldSelect>
  );
}

function Empty({ children }: { children: string }) {
  return (
    <div
      className="px-3.5 pb-3 text-xs"
      style={{ color: "var(--pg-muted-fg)" }}
      data-options-empty=""
    >
      {children}
    </div>
  );
}

// ------------------------------------------------------ text variables

const TEXT_VARIABLE_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.definition,
    fields: [
      { path: "textVariableName", label: M.name },
      { path: "textVariableType", label: M.type },
      { path: "textVariableContents", label: M.text },
      { path: "textVariableTextBefore", label: M.textBefore },
      { path: "textVariableTextAfter", label: M.textAfter },
      { path: "textVariableDateFormat", label: M.dateFormat },
    ],
  },
];

/** The id half of an address (`textVariable:<id>` → `<id>`). */
const idOf = (address: string) => address.slice(address.indexOf(":") + 1);

function AddressListPanel({
  title,
  picker,
  testId,
  selector,
  sections,
  empty,
  actions,
  namePath = "name",
  labelOf,
  note,
}: {
  /** The panel's title, the picker's label and the empty state: message
   *  keys, in the editor's locale when shown. */
  title: string;
  picker: string;
  testId: string;
  selector: string;
  /** The path that holds the object's name, where it is not `name`
   *  (a text variable's is `textVariableName`). */
  namePath?: string;
  /** Words for an address whose kind has no name path (a condition is
   *  named in its collection, a guide is described): R13, ADR 254. */
  labelOf?: (address: string) => string | undefined;
  sections: readonly SectionSpec[];
  empty: string;
  /** Create / delete / … buttons over typed core commands (the picked
   *  address, or null when the list is empty). */
  actions?: (address: string | null) => ReactNode;
  /** One line under the actions: what the panel's edits reach. */
  note?: string;
}) {
  const strings = useStrings();
  const query = useQuery(selector);
  // A failed read lists nothing to edit and says so; it is not the empty
  // state, which would claim the document has none.
  const list = query.error !== null ? null : query.list;
  const names = useObjectNames(list, namePath);
  const [pick, setPick] = useState("");
  const address = pick && list?.includes(pick) ? pick : (list?.[0] ?? null);
  const targets = address ? [address] : [];
  return (
    <div
      data-object-options-panel={
        query.error !== null ? "failed" : list ? testId : "loading"
      }
      data-options-target={address ?? ""}
    >
      <CockpitPanelHeader title={strings.t(title)} />
      {actions && (
        <div
          className="flex flex-wrap gap-[5px] px-3.5 pb-2"
          data-options-actions={testId}
        >
          {actions(address)}
        </div>
      )}
      {note ? (
        <div
          className="pg-ui-xs px-3.5 pb-2"
          data-options-note={testId}
          style={{ color: "var(--pg-muted-fg)", lineHeight: 1.45 }}
        >
          {strings.t(note)}
        </div>
      ) : null}
      {address ? (
        <>
          <div className="px-3.5 pb-2">
            <CockpitRow label={strings.t(picker)}>
              <Picker
                testId={testId}
                value={address}
                options={(list ?? []).map((a) => ({
                  value: a,
                  label: displayName(names.get(a) ?? labelOf?.(a) ?? idOf(a)),
                }))}
                onChange={setPick}
              />
            </CockpitRow>
          </div>
          <SchemaSections
            key={address}
            targets={targets}
            sections={sectionsIn(strings, sections)}
            testId={testId}
          />
        </>
      ) : query.error !== null ? (
        <LoadFailed
          message={strings.t(M.loadFailed, { what: strings.t(title) })}
          detail={query.error}
          onRetry={query.retry}
        />
      ) : (
        <Empty>{strings.t(empty)}</Empty>
      )}
    </div>
  );
}

export function TextVariablesPanel() {
  const strings = useStrings();
  return (
    <AddressListPanel
      title={M.textVariables}
      picker={M.textVariable}
      testId="textVariable"
      selector="textVariable"
      namePath="textVariableName"
      sections={TEXT_VARIABLE_SECTIONS}
      empty={M.noTextVariables}
      note={M.sharedDefinition}
      actions={(address) => (
        <>
          <CoreCommandButton
            op="createTextVariable"
            label={strings.t(M.new)}
            testId="text-variable-new"
            prefill={{ name: strings.t(M.newVariable), contents: "" }}
          />
          <CoreCommandButton
            op="deleteTextVariable"
            label={strings.t(M.delete)}
            testId="text-variable-delete"
            disabled={!address}
            args={address ? { variableId: address } : undefined}
          />
        </>
      )}
    />
  );
}

// ------------------------------------------------------ gradient options

/** A gradient's ramp (`gradient:<id>`, ADR 132 virtual paths over
 *  `editGradient`): its name, type and STOPS. The stops are a list of
 *  records — the PropertyField's item editor adds, removes, reorders and
 *  edits one stop at a time, each edit ONE `set` of the whole ramp = one
 *  undo step (§12.8). */
const GRADIENT_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.gradient,
    fields: [
      { path: "name", label: M.name },
      { path: "kind", label: M.type },
      {
        path: "stops",
        label: M.stops,
        items: {
          itemLabel: "stopColor",
          fields: [
            {
              field: "stopColor",
              label: M.colour,
              style: "collection",
              props: { collectionName: "swatches" },
            },
            { field: "locationPct", label: M.location },
            { field: "midpointPct", label: M.midpoint },
          ],
          newItem: { stopColor: "Color/Black", locationPct: 100 },
        },
      },
    ],
  },
];

export function GradientOptionsPanel() {
  const strings = useStrings();
  return (
    <AddressListPanel
      title={M.gradientOptions}
      picker={M.gradient}
      testId="gradient"
      selector="gradient"
      sections={GRADIENT_SECTIONS}
      empty={M.noGradients}
      actions={(address) => (
        <>
          <CoreCommandButton
            op="createGradient"
            label={strings.t(M.new)}
            testId="gradient-new"
            prefill={() => ({
              spec: {
                selfId: `Gradient/u${Date.now().toString(36)}`,
                name: strings.t(M.newGradient),
                kind: "Linear",
                stops: [
                  { stopColor: "Color/Paper", locationPct: 0 },
                  { stopColor: "Color/Black", locationPct: 100 },
                ],
              },
            })}
          />
          <CoreCommandButton
            op="deleteGradient"
            label={strings.t(M.delete)}
            testId="gradient-delete"
            disabled={!address}
            args={address ? { gradientId: address } : undefined}
          />
        </>
      )}
    />
  );
}

// --------------------------------------------------------------- guides

const GUIDE_SECTIONS: readonly SectionSpec[] = [
  { title: M.guide, fields: [{ path: "position", label: M.position }] },
];

/** A guide has no name; it is described as InDesign's Guides dialog
 *  would place it ("Vertical guide at 100 pt, page 1"). */
function guideLabel(strings: Strings, guide: GuideSummary): string {
  const at = Math.round(guide.position * 100) / 100;
  return strings.t(
    guide.orientation === "vertical" ? M.verticalGuide : M.horizontalGuide,
    { at, page: guide.pageIndex + 1 },
  );
}

export function GuidesPanel() {
  const strings = useStrings();
  const spreads = useCollection<SpreadSummary>("spreads");
  const labelOf = (address: string) => {
    const id = idOf(address);
    for (const s of spreads ?? [])
      for (const g of s.guides ?? [])
        if (g.id === id) return guideLabel(strings, g);
    return undefined;
  };
  return (
    <AddressListPanel
      title={M.guides}
      picker={M.guide}
      testId="guide"
      selector="guide"
      labelOf={labelOf}
      sections={GUIDE_SECTIONS}
      empty={M.noGuides}
    />
  );
}

// Numbering List Options moved to Named lists (panels/type/named-lists.tsx):
// a staged editor under Bullets and numbering (ADR 1248).

const FIELD_SECTIONS: readonly SectionSpec[] = [
  { title: M.field, fields: [{ path: "value", label: M.value }] },
];

export function FieldOptionsPanel() {
  const strings = useStrings();
  // Insert places a field at a plain caret (the brief's 17.15): with no
  // caret, or a selection, there is nowhere to put one.
  const { contentSelection: sel } = useContentSelection();
  const caret = sel && sel.start === sel.end ? sel : null;
  return (
    <AddressListPanel
      title={M.textFields}
      picker={M.textField}
      testId="field"
      selector="field"
      sections={FIELD_SECTIONS}
      empty={M.noTextFields}
      note={M.insertAtCaret}
      actions={(address) => {
        // `field:<story>@<offset>` — the command addresses the marker by
        // its story and offset.
        const m = address ? /^field:(.+)@(\d+)$/.exec(address) : null;
        return (
          <>
            <CoreCommandButton
              op="insertField"
              label={strings.t(M.insert)}
              testId="field-insert"
              disabled={!caret}
              prefill={{
                ...(caret
                  ? { storyId: `story:${caret.storyId}`, offset: caret.start }
                  : {}),
                field: {
                  placeholder: {
                    plugin: "media.paged.data",
                    key: "field",
                    value: "",
                  },
                },
              }}
            />
            <CoreCommandButton
              op="setFieldValue"
              label={strings.t(M.setValue)}
              testId="field-set-value"
              disabled={!m}
              prefill={
                m
                  ? { storyId: `story:${m[1]}`, offset: Number(m[2]) }
                  : undefined
              }
            />
          </>
        );
      }}
    />
  );
}
