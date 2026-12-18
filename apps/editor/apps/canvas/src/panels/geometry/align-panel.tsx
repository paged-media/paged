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

// SDK Phase 5 (v1 sweep) — Align panel.
//
// InDesign's Align panel: Align Objects (six edges and centres), Distribute
// Objects (the same six, spacing that edge evenly), Distribute Spacing
// (equal gaps), each against the scope in "Align to": the selection, a
// key object, the margins, the page or the spread. "Use spacing" fixes
// the step / gap to a typed distance. Per `docs/archive/editor/panel-catalog.md`
// §6 Tier 3 + §10 audit register: declares `writes: ["geometry"]`.
//
// ADR 323 — the panel computes and sends no geometry itself: each button
// invokes the TYPED command `paged.align.objects` with
// `{ kind, targets, to, key?, spacing? }` (align-plan.ts), which reads the
// targets' spread-space geometry and commits ONE batch — one undo step. A
// script invokes the same command.
//
// WP4.4 — the page scopes read the pages' placement and margins (engine
// WP2.7). With "Key object", the selection's first object is the key; a
// click on another selected object makes that one the key (the canvas
// click path, `clickKeyObject`), and the selection chrome draws it with a
// thicker outline. The scope and the key are per editor (ALIGN_SCOPE).
//
// Direct Layout 18.01 (editor ADR 1248) — with one object and a selection
// scope, Align offers the page and the margins beside the two-object
// hint. Hovering or focusing a distribute or spacing button plans the move
// with the command's own planner (`planAlign`, nothing is written) and
// says how many objects would move and whether the key stays put.

import { useState, useSyncExternalStore } from "react";

import {
  ALIGN_SCOPE,
  chooseKeyObject,
  effectiveKeyObject,
  Icon,
  isSameElement,
  previewAlignReference,
  useCanvasClient,
  useObjectModel,
  useRegistries,
  useScoped,
  useSelection,
  type AlignTo,
} from "@paged-media/shell";
import { KitSelect, LengthInput } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  ALIGN_COMMAND,
  planAlign,
  type AlignArgs,
  type AlignKind,
} from "../../commands/align-plan";
import {
  readAlignPages,
  readSpreadTargets,
} from "../../commands/spread-targets";

const M = defineMessages("app.alignPanel", {
  alignLeft: "Align left",
  centerH: "Center horizontally",
  alignRight: "Align right",
  alignTop: "Align top",
  centerV: "Center vertically",
  alignBottom: "Align bottom",
  distributeLeft: "Distribute left edges",
  distributeH: "Distribute horizontal centers",
  distributeRight: "Distribute right edges",
  distributeTop: "Distribute top edges",
  distributeV: "Distribute vertical centers",
  distributeBottom: "Distribute bottom edges",
  spaceH: "Distribute horizontal space",
  spaceV: "Distribute vertical space",
  alignTo: "Align to",
  selection: "Selection",
  keyObject: "Key object",
  margins: "Margins",
  page: "Page",
  spread: "Spread",
  alignObjects: "Align objects",
  align: "Align",
  distribute: "Distribute objects",
  distributeSpacing: "Distribute spacing",
  spacingToggle: "Use spacing",
  spacingValue: "Spacing",
  selectToAlign: "Select 2 or more objects to align.",
  selectToAlignPage: "Select an object to align.",
  selectToDistribute: "Select 3 or more objects to distribute.",
  keyHint: "Click a selected object to make it the key object.",
  keyObjectChoice: "Key object",
  keyObjectOption: "{kind} {n}",
  keyObjectFirst: "{kind} {n} (first selected)",
  kindObject: "Object",
  kindTextFrame: "Text frame",
  kindRectangle: "Rectangle",
  kindEllipse: "Ellipse",
  kindPolygon: "Polygon",
  kindLine: "Line",
  kindGroup: "Group",
  alignToPage: "Align to page",
  alignToMargins: "Align to margins",
  willMove:
    "{count, plural, =0 {Nothing moves.} one {# object will move.} other {# objects will move.}}",
  keyStays: "The key stays put.",
});

const KIND_NAME: Record<string, string> = {
  textFrame: M.kindTextFrame,
  rectangle: M.kindRectangle,
  oval: M.kindEllipse,
  polygon: M.kindPolygon,
  graphicLine: M.kindLine,
  group: M.kindGroup,
};

type Button = { kind: AlignKind; icon: string; hint: string };

// Object-alignment glyphs (objects against a key edge), shared with the
// control bar. `hint` is a message key, shown through the editor's strings.
export const ALIGN_H: Button[] = [
  { kind: "left", icon: "ui-obj-align-left", hint: M.alignLeft },
  { kind: "centerH", icon: "ui-obj-align-center-h", hint: M.centerH },
  { kind: "right", icon: "ui-obj-align-right", hint: M.alignRight },
];
export const ALIGN_V: Button[] = [
  { kind: "top", icon: "ui-obj-align-top", hint: M.alignTop },
  { kind: "centerV", icon: "ui-obj-align-center-v", hint: M.centerV },
  { kind: "bottom", icon: "ui-obj-align-bottom", hint: M.alignBottom },
];

const DISTRIBUTE_H: Button[] = [
  { kind: "distributeLeft", icon: "ui-dist-left", hint: M.distributeLeft },
  { kind: "distributeH", icon: "ui-dist-center-h", hint: M.distributeH },
  { kind: "distributeRight", icon: "ui-dist-right", hint: M.distributeRight },
];
const DISTRIBUTE_V: Button[] = [
  { kind: "distributeTop", icon: "ui-dist-top", hint: M.distributeTop },
  { kind: "distributeV", icon: "ui-dist-center-v", hint: M.distributeV },
  {
    kind: "distributeBottom",
    icon: "ui-dist-bottom",
    hint: M.distributeBottom,
  },
];
const SPACING: Button[] = [
  { kind: "spaceH", icon: "ui-space-h", hint: M.spaceH },
  { kind: "spaceV", icon: "ui-space-v", hint: M.spaceV },
];

const SCOPE_LABEL: Record<AlignTo, string> = {
  selection: M.selection,
  keyObject: M.keyObject,
  margins: M.margins,
  page: M.page,
  spread: M.spread,
};
const SCOPES: AlignTo[] = [
  "selection",
  "keyObject",
  "margins",
  "page",
  "spread",
];

export function AlignPanel() {
  const strings = useStrings();
  const registries = useRegistries();
  const model = useObjectModel();
  const { elementSelection } = useSelection();
  const store = useScoped(ALIGN_SCOPE);
  const scope = useSyncExternalStore(store.subscribe, store.get, store.get);
  const client = useCanvasClient();
  // "Use spacing" is the editor's, shared with the control bar (09.08).
  const useSpacing = scope.useSpacing === true;
  const spacingPt = scope.spacing ?? 0;
  const setUseSpacing = (on: boolean) =>
    store.set({ ...store.get(), useSpacing: on });
  const setSpacingPt = (pt: number) =>
    store.set({ ...store.get(), spacing: pt });
  // The planned move of the distribute or spacing button under the pointer
  // or the focus: how many objects it moves, for the selection it was
  // planned on (a later selection drops it).
  const [hover, setHover] = useState<AlignKind | null>(null);
  const [planned, setPlanned] = useState<{
    kind: AlignKind;
    on: string;
    moves: number;
  } | null>(null);

  const count = elementSelection.length;
  const pageScope =
    scope.to === "page" || scope.to === "margins" || scope.to === "spread";
  const alignEnabled = count >= (pageScope ? 1 : 2);
  const distributeEnabled = count >= (pageScope || useSpacing ? 2 : 3);
  const key = effectiveKeyObject(scope, elementSelection);

  const selectionKey = JSON.stringify(elementSelection);
  const argsFor = (kind: AlignKind): AlignArgs | null => {
    if (!model || count === 0) return null;
    return {
      kind,
      targets: elementSelection.map((id) => model.addressOf(id)),
      to: scope.to,
      ...(key ? { key: model.addressOf(key) } : {}),
      ...(useSpacing &&
      (kind.startsWith("distribute") || kind.startsWith("space"))
        ? { spacing: spacingPt }
        : {}),
    };
  };

  /** What a plan was made for: the selection and the spacing. */
  const planKey = `${selectionKey}|${useSpacing ? spacingPt : "-"}`;

  /** Plan `kind` on the selection as the command would, writing nothing. */
  async function plan(kind: AlignKind) {
    const args = argsFor(kind);
    if (!args) return;
    const on = planKey;
    const targets = await readSpreadTargets(client, args.targets).catch(
      () => [],
    );
    const pages = pageScope ? await readAlignPages(client).catch(() => []) : [];
    const moves = planAlign(args, targets, pages).length;
    setPlanned({ kind, on, moves });
  }

  async function align(kind: AlignKind) {
    const args = argsFor(kind);
    if (!args) return;
    try {
      await registries.commands.invoke(ALIGN_COMMAND, args);
    } catch (err) {
      console.warn(`paged.align: ${kind} refused`, err);
    }
  }

  // D-07 / UXI-SEL-018: hovering or focusing an align button shows on the
  // canvas what it aligns against.
  const preview = (on: boolean) => previewAlignReference(store, on);
  const moving = (btn: Button) =>
    btn.kind.startsWith("distribute") || btn.kind.startsWith("space");
  const show = (btn: Button, on: boolean) => {
    preview(on);
    if (!moving(btn)) return;
    setHover(on ? btn.kind : null);
    if (on) void plan(btn.kind);
  };
  const shownPlan =
    planned && planned.on === planKey && planned.kind === hover
      ? planned
      : null;
  const iconBtn = (btn: Button, on: boolean) => (
    <button
      type="button"
      key={btn.kind}
      data-align-kind={btn.kind}
      disabled={!on}
      title={strings.t(btn.hint)}
      aria-label={strings.t(btn.hint)}
      className="flex h-[30px] w-[32px] items-center justify-center rounded-[6px] border border-input bg-background hover:bg-muted/60 disabled:opacity-50"
      style={{ color: "var(--chrome-icon)" }}
      onPointerEnter={() => show(btn, on)}
      onPointerLeave={() => show(btn, false)}
      onFocus={() => show(btn, on)}
      onBlur={() => show(btn, false)}
      onClick={() => {
        void align(btn.kind);
      }}
    >
      <Icon name={btn.icon} size={15} />
    </button>
  );
  const divider = (
    <div
      className="w-px self-stretch"
      style={{ background: "var(--pg-border)" }}
    />
  );

  return (
    <div className="p-3 flex flex-col gap-2" data-align-panel="ready">
      <div className="mb-px">
        <div
          className="text-[11.5px] mb-[5px]"
          style={{ color: "var(--pg-muted-fg)" }}
        >
          {strings.t(M.alignTo)}
        </div>
        <KitSelect
          aria-label={strings.t(M.alignTo)}
          value={scope.to}
          onChange={(e) => {
            store.set({ to: e.target.value as AlignTo, key: null });
          }}
          data-align-scope
        >
          {SCOPES.map((s) => (
            <option key={s} value={s}>
              {strings.t(SCOPE_LABEL[s])}
            </option>
          ))}
        </KitSelect>
        {scope.to === "keyObject" ? (
          <>
            {count >= 2 && key ? (
              // D-07 — the key chosen explicitly, beside the canvas click.
              <div className="mt-[6px]">
                <KitSelect
                  aria-label={strings.t(M.keyObjectChoice)}
                  data-key-object-choice
                  value={String(
                    elementSelection.findIndex((id) => isSameElement(id, key)),
                  )}
                  onChange={(e) => {
                    const picked = elementSelection[Number(e.target.value)];
                    if (picked)
                      chooseKeyObject(store, elementSelection, picked);
                  }}
                >
                  {elementSelection.map((id, i) => {
                    const kind = strings.t(KIND_NAME[id.kind] ?? M.kindObject);
                    return (
                      <option key={`${id.kind}:${String(id.id)}`} value={i}>
                        {strings.t(
                          i === 0 ? M.keyObjectFirst : M.keyObjectOption,
                          {
                            kind,
                            n: i + 1,
                          },
                        )}
                      </option>
                    );
                  })}
                </KitSelect>
              </div>
            ) : null}
            <div
              className="mt-1 text-xs text-muted-foreground"
              data-key-object-hint
            >
              {strings.t(M.keyHint)}
            </div>
          </>
        ) : null}
      </div>
      <div className="pg-label pt-1">{strings.t(M.alignObjects)}</div>
      <div className="flex gap-2" role="group" aria-label={strings.t(M.align)}>
        <div className="flex gap-1">
          {ALIGN_H.map((b) => iconBtn(b, alignEnabled))}
        </div>
        {divider}
        <div className="flex gap-1">
          {ALIGN_V.map((b) => iconBtn(b, alignEnabled))}
        </div>
      </div>
      <div className="pg-label pt-2">{strings.t(M.distribute)}</div>
      <div
        className="flex gap-2"
        role="group"
        aria-label={strings.t(M.distribute)}
      >
        <div className="flex gap-1">
          {DISTRIBUTE_H.map((b) => iconBtn(b, distributeEnabled))}
        </div>
        {divider}
        <div className="flex gap-1">
          {DISTRIBUTE_V.map((b) => iconBtn(b, distributeEnabled))}
        </div>
      </div>
      <div className="pg-label pt-2">{strings.t(M.distributeSpacing)}</div>
      <div
        className="flex gap-1"
        role="group"
        aria-label={strings.t(M.distributeSpacing)}
      >
        {SPACING.map((b) => iconBtn(b, distributeEnabled))}
      </div>
      <div className="-mx-3 mt-1 flex items-center gap-2 border-t border-input px-3 pt-[10px]">
        <button
          type="button"
          role="switch"
          aria-checked={useSpacing}
          aria-label={strings.t(M.spacingToggle)}
          data-use-spacing
          onClick={() => setUseSpacing(!useSpacing)}
          className="relative w-[30px] h-[17px] shrink-0 rounded-full border-0"
          style={{
            background: useSpacing
              ? "var(--pg-primary, var(--chrome-accent))"
              : "var(--chrome-divider)",
          }}
        >
          <span
            className="absolute top-[2px] w-[13px] h-[13px] rounded-full bg-white shadow"
            style={{ left: useSpacing ? 15 : 2 }}
          />
        </button>
        <span className="flex-1 text-xs" style={{ color: "var(--pg-fg)" }}>
          {strings.t(M.spacingToggle)}
        </span>
        <span className="w-[92px]" data-spacing-value>
          <LengthInput
            aria-label={strings.t(M.spacingValue)}
            valuePt={spacingPt}
            disabled={!useSpacing}
            onChangePt={setSpacingPt}
          />
        </span>
      </div>
      {shownPlan ? (
        <div
          className="text-xs"
          role="status"
          data-align-plan={shownPlan.kind}
          data-align-plan-moves={shownPlan.moves}
          style={{ color: "var(--pg-fg)" }}
        >
          {strings.t(M.willMove, { count: shownPlan.moves })}
          {key && scope.to === "keyObject" ? ` ${strings.t(M.keyStays)}` : ""}
        </div>
      ) : null}
      {alignEnabled ? null : (
        <div className="text-xs text-muted-foreground" data-align-hint>
          {strings.t(pageScope ? M.selectToAlignPage : M.selectToAlign)}
        </div>
      )}
      {count === 1 && !pageScope ? (
        // One object and a selection scope: the page and its margins are
        // the useful targets (18.01).
        <div className="flex gap-1" data-align-single>
          {(["page", "margins"] as const).map((to) => (
            <button
              key={to}
              type="button"
              data-align-to-offer={to}
              className="h-[24px] rounded border border-input px-2 text-xs"
              onClick={() => store.set({ to, key: null })}
            >
              {strings.t(to === "page" ? M.alignToPage : M.alignToMargins)}
            </button>
          ))}
        </div>
      ) : null}
      {!distributeEnabled && alignEnabled ? (
        <div className="text-xs text-muted-foreground" data-distribute-hint>
          {strings.t(M.selectToDistribute)}
        </div>
      ) : null}
    </div>
  );
}
