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

// SDK Phase 3 — Paragraph panel.
//
// Declarative composition over the paragraph layout apply arms
// (indents, spacing, drop caps, hyphenation, keep options). W2.1
// (2026-06-06) adds the bespoke **Paragraph rules** disclosure:
// rule above / rule below ride the whole-struct
// `Value::ParagraphRule` path (no catalog leaf emits that shape), so
// the disclosure is hand-wired here on the effects-panel drop-shadow
// precedent — the pill toggles the rule on/off (a `null` clears it),
// and the indented fields patch Weight + Offset on the struct.
// Content-scope bindings; the apply layer rounds the range to whole
// paragraphs (paragraphs are atomic).
//
// ADR 023 phase C/D — REWIRED, not rewritten. Every composition field
// retargets through `useBindings`, which now resolves through the
// binding-provider seam; nothing in the composition changed. The
// bespoke rule rows read the seam's verdict for the same reason the
// Character panel's do: `absent` (an active provider owns the selection
// and has no paragraph rule) is a SEAM, not a mixed value, and it must
// never be answered from core — the text caret is independent of a
// plugin's edit context, so falling through would show whatever
// paragraph was last touched.
//
// ADR 323 — the composition fields (align, indents, spacing, drop cap,
// hyphenation, keep options, span columns: 21 paths) are migrated
// `PropertyField`s (paragraph.composition.ts). The rule rows keep their
// bespoke toggle + weight / offset UI (a `ParagraphRuleSpec` struct is
// opaque in the schema), but read and write through `host.objects`
// (`useObjectField` on the text selection's `storyRange`): one write =
// one undo step, wrapped in `ObjectFieldFrame` for "Bind to data…" and
// the badges. An edit context that owns the selection (a sheet cell)
// still answers the field — `absent` there is a seam, never core's
// answer for some other paragraph.

import { Suspense } from "react";
import {
  CatalogRegistryProvider,
  CompositionRenderer,
  ObjectFieldFrame,
  PanelMenu,
  TogglePill,
  lazyPart,
  useBarPinsAvailable,
  useObjectField,
  usePanelMenuHosted,
  type FeatureId,
} from "@paged-media/shell";
import { FieldGrid, SectionValue } from "@paged-media/panel-kit";
import { NumberInput } from "@paged-media/ui";
import type { ParagraphRuleSpec } from "@paged-media/client";

import { PROPERTIES_PANEL_ID } from "../../cockpit/inspector-focus";
import { appCatalogRegistry } from "../catalog-registry";
import { AlignMenu } from "./align-menu";
import {
  alignComposition,
  indentFields,
  indentsTitle,
  paragraphSections,
} from "./paragraph.composition";
import {
  IndentDiagram,
  ParagraphActions,
  ParagraphStyleRow,
  useParagraphMenu,
} from "./paragraph-extras";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.paragraphPanel", {
  options: "Options for Paragraph",
  ruleAbove: "Rule above",
  ruleBelow: "Rule below",
  weight: "Weight",
  offset: "Offset",
  on: "On",
  off: "Off",
  mixed: "Mixed",
});

/** A pinned field needs what search's "Pin to bar" asks for. */
const PIN_FEATURES: readonly FeatureId[] = [`panel:${PROPERTIES_PANEL_ID}`];

/** A rule with `on: false` is "present but off"; `null` — or, through
 *  host.objects, a spec whose every field is null — is "no rule at all".
 *  The pill treats both as off and toggles to a sensible default-on spec
 *  / clears to null. */
function ruleIsOn(spec: ParagraphRuleSpec | null): boolean {
  if (spec == null || spec.on === false) return false;
  return spec.on === true || spec.weight != null;
}

const DEFAULT_RULE: ParagraphRuleSpec = {
  on: true,
  weight: 1,
  offset: 0,
  color: null,
  tint: null,
  leftIndent: null,
  rightIndent: null,
  width: null,
};

function RuleRow({
  name,
  testId,
  path,
}: {
  name: string;
  testId: string;
  path: "paragraphRuleAbove" | "paragraphRuleBelow";
}) {
  const strings = useStrings();
  const field = useObjectField({ path, scope: "content" });
  const spec =
    field.state.state === "value" &&
    field.state.value &&
    typeof field.state.value === "object"
      ? (field.state.value as ParagraphRuleSpec)
      : null;
  const disabled = field.commit == null;
  const write = (next: ParagraphRuleSpec | null) => void field.commit?.(next);
  const on = ruleIsOn(spec);
  // PN-25: a spec whose weight or offset is null (no rule, read through
  // host.objects) turns on as the default rule the row shows (1 pt,
  // offset 0), keeping every field the spec does carry.
  const withDefaults = (base: ParagraphRuleSpec | null): ParagraphRuleSpec =>
    base
      ? {
          ...base,
          on: true,
          weight: base.weight ?? DEFAULT_RULE.weight,
          offset: base.offset ?? DEFAULT_RULE.offset,
        }
      : DEFAULT_RULE;
  const patch = (delta: Partial<ParagraphRuleSpec>) => {
    write({ ...withDefaults(spec), ...delta });
  };
  const absent = field.bindingState === "absent";
  const weight = strings.t(M.weight);
  const offset = strings.t(M.offset);
  return (
    <ObjectFieldFrame
      field={field}
      data-rule-row={testId}
      data-seam={absent ? "true" : undefined}
    >
      <div style={{ opacity: absent ? 0.55 : 1 }}>
        {/* The closed section's heading: "Rule above", and nothing while
            it is off. */}
        <SectionValue
          words={name}
          text={
            field.state.state === "mixed"
              ? strings.t(M.mixed)
              : field.state.state === "value"
                ? strings.t(on ? M.on : M.off)
                : null
          }
          brief={field.state.state === "mixed" ? undefined : ""}
          resting={field.state.state === "value" && !on}
        />
        <div className="pg-check-row">
          <span>{name}</span>
          <TogglePill
            checked={on}
            mixed={field.state.state === "mixed"}
            disabled={disabled}
            testId={testId}
            label={name}
            onToggle={(next) => {
              // On → write the spec; off → clear the whole rule (null).
              write(next ? withDefaults(spec) : null);
            }}
          />
        </div>
        {on && (
          <FieldGrid columns={2} gap={14} data-rule-fields={testId}>
            <div>
              <span className="pg-field-name pg-field-over" aria-hidden="true">
                {weight}
              </span>
              <NumberInput
                suffix="pt"
                value={spec?.weight ?? 1}
                min={0}
                disabled={disabled}
                onChange={() => {}}
                onCommit={(next) => patch({ weight: next })}
                aria-label={`${name}: ${weight}`}
              />
            </div>
            <div>
              <span className="pg-field-name pg-field-over" aria-hidden="true">
                {offset}
              </span>
              <NumberInput
                suffix="pt"
                value={spec?.offset ?? 0}
                disabled={disabled}
                onChange={() => {}}
                onCommit={(next) => patch({ offset: next })}
                aria-label={`${name}: ${offset}`}
              />
            </div>
          </FieldGrid>
        )}
      </div>
    </ObjectFieldFrame>
  );
}

const SectionPin = lazyPart(() => import("./section-pin"));

/** The pin of Indents and spacing, where a control bar takes pins. */
function IndentsPin() {
  const strings = useStrings();
  const available = useBarPinsAvailable();
  if (!available) return null;
  return (
    <Suspense fallback={null}>
      <SectionPin
        section={indentsTitle(strings)}
        context="text"
        fields={indentFields(strings)}
        features={PIN_FEATURES}
      />
    </Suspense>
  );
}

/** The Paragraph section (Direct Layout 17.11): the style and the
 *  alignment first where there is room for them, then the sections of
 *  fields (paragraph.composition.ts), each closed one saying what it
 *  holds. The Paragraph panel and the Properties inspector's Paragraph
 *  section render this one section (inside a catalog registry); `actions`
 *  draws "Check breaks" and "Edit style…" under it, which the panel has in
 *  its footer. */
export function ParagraphSection({ actions = true }: { actions?: boolean }) {
  const strings = useStrings();
  const ruleNames = [strings.t(M.ruleAbove), strings.t(M.ruleBelow)] as const;
  const sections = paragraphSections(strings, {
    pin: <IndentsPin />,
    align: <AlignMenu />,
    diagram: <IndentDiagram />,
    ruleNames,
    rules: (
      <div data-section="Paragraph rules" className="pg-paragraph-rules">
        <RuleRow
          name={ruleNames[0]}
          testId="rule-above"
          path="paragraphRuleAbove"
        />
        <RuleRow
          name={ruleNames[1]}
          testId="rule-below"
          path="paragraphRuleBelow"
        />
      </div>
    ),
  });
  return (
    <div data-paragraph-section="">
      <ParagraphStyleRow />
      <div className="pg-paragraph-align pg-tall-only">
        <CompositionRenderer composition={alignComposition()} />
      </div>
      <div data-section="Paragraph">
        {sections.map((composition) => (
          <CompositionRenderer
            key={String(composition.props?.title)}
            composition={composition}
          />
        ))}
      </div>
      {actions ? (
        <div className="pg-paragraph-actions">
          <ParagraphActions />
        </div>
      ) : null}
    </div>
  );
}

export function ParagraphPanel() {
  const strings = useStrings();
  const hosted = usePanelMenuHosted();
  const entries = useParagraphMenu();
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="pg-panel" data-paragraph-panel="ready">
        <div className="pg-panel-scroll">
          <div className="pg-paragraph-body">
            <ParagraphSection actions={false} />
          </div>
        </div>
        {/* A low dock has both in the panel's menu alone. */}
        <div
          className={hosted ? "pg-panel-foot pg-tall-only" : "pg-panel-foot"}
        >
          <PanelMenu label={strings.t(M.options)} items={entries} />
          <span className="pg-panel-foot-end pg-paragraph-foot">
            <ParagraphActions />
          </span>
        </div>
      </div>
    </CatalogRegistryProvider>
  );
}
