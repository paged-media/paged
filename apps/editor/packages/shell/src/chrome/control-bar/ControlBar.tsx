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

// The control bar of Direct Layout (editor ADR 1254; brief chapters 05,
// 07 and 09). One bar for every context: what it offers comes from the
// control and group registries (the host's `paged.layout.*` controls and
// a bundle's), the user's pins and order, and the older
// `controlBarGroup` contributions through their adapter. The pure
// allocator (`bar-layout.ts`) decides what shows; this draws it:
//
//   [target · Frame|Text] [group] [group] … [More · n] [Customize]
//
// - Two rows: each field has its label above it; a group is labelled for
//   assistive technology and carries ↗ when it names its full section.
// - More is a popover in the bar: the displaced groups in the bar's order,
//   with a count and a search; the fields in it are the same fields with
//   the same drafts, and the one being edited keeps the focus when the
//   window narrows it into More (07.05). A field holding an invalid value
//   keeps More open.
// - Customize, last: this context's pins and order, Move up / Move down,
//   Pin from search, Reset for this context only (07.06).
// - Frozen while a pointer is down, a value is typed or a picker is open.
// - Each control renders in its own boundary: a failure disables that
//   control only, says so, and offers "Reload controls" (09.77). Inside an
//   edit context it also says the context's edits are kept and offers the
//   shell's own way out, "Review changes", through the context's exit
//   resolver, whatever the failed strip was.

import { keepFieldKeys } from "@paged-media/panel-kit";
import type { ControlContribution } from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";
import { Icon } from "@paged-media/ui";
import {
  Component,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { appliesIn } from "../../registries/controls";
import { useOptionalEditContextStack } from "../../state/edit-context-stack";
import { applicationOf } from "../../state/documents/document-kind";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { barPinsOf as pinDoorOf, pinOffered } from "../../state/bar-pins";
import type { FeatureId, FeatureStore } from "../../state/features";
import { CONTROL_BAR as M } from "./messages";
import { publishWorkspaceBar } from "./bar-allocation";
import {
  allocateBar,
  type BarEntry,
  type BarLayout,
  type BarMode,
} from "./bar-layout";
import {
  applicableControls,
  barEntryOf,
  barGroupViews,
  createLabelMeasure,
  type BarGroupView,
} from "./bar-entries";
import {
  moveEntry,
  offeredPrefs,
  orderBar,
  pinControl,
  propertyPinId,
  resetBar,
  unpinControl,
  useBarPrefs,
} from "./bar-arrangement";
import { BarCommandButton, BarPropertyField } from "./BarField";
import { BarLabelSlot } from "./label-slot";
import { BarLocalChanges } from "./LocalChanges";
import { BarGroupSummary } from "./BarSummary";
import { BarTarget } from "./BarTarget";
import {
  BAR_CONTEXT,
  LAYOUT_CONTEXT,
  useBarContexts,
  type BarContexts,
} from "./contexts";
import { contextLabel } from "../../state/edit-context-store";
import { useToolOptionControls } from "./tool-options";
import { useViewToolControls } from "./view-tool";

/** The target until it is measured. */
const START_DEFAULT = 220;
/** The bar's own padding, More and Customize (control-bar.css). */
const BAR_PADDING = 24;
const MORE_WIDTH = 112;
const CUSTOMIZE_WIDTH = 36;
/** What "Customize" under its glyph needs beyond the glyph. */
const CUSTOMIZE_WORD = 44;

/** What the bar's entries took when they were drawn, by entry and form. */
interface DrawnWidths {
  for: string;
  px: Readonly<Record<string, number>>;
}
const NOTHING_DRAWN: Readonly<Record<string, number>> = {};

/** An entry with the widths it took in place of its estimates. */
function asDrawn(e: BarEntry, px: Readonly<Record<string, number>>): BarEntry {
  const compact = px[`${e.id} compact`] ?? e.compact;
  const label = px[`${e.id} label`] ?? e.label;
  return {
    ...e,
    full: px[`${e.id} full`] ?? e.full,
    ...(compact !== undefined ? { compact } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

// ── the boundary (09.77) ─────────────────────────────────────────────

/** The way out of the active edit context while a control of the bar has
 *  failed (09.77): the shell's own route, whatever the module's strip did.
 *  Null outside an edit context. */
interface RecoveryExit {
  context: string;
  retainedText: string;
  retainedTitle: string;
  label: string;
  title: string;
  run: () => void;
}

class ControlBoundary extends Component<
  {
    id: string;
    children: ReactNode;
    failedText: string;
    unavailableText: string;
    reloadText: string;
    exit: RecoveryExit | null;
  },
  { failed: boolean; generation: number }
> {
  state = { failed: false, generation: 0 };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    // eslint-disable-next-line no-console
    console.error(`[${this.props.id}] control failed:`, error);
  }
  render() {
    const { exit } = this.props;
    if (this.state.failed)
      return (
        <span
          data-control-failed={this.props.id}
          role="status"
          title={this.props.failedText}
          style={failedStyle}
        >
          <Icon name="ui-warn" size={12} />
          <span data-controls-unavailable="">{this.props.unavailableText}</span>
          {exit ? (
            <span data-edits-retained={exit.context} title={exit.retainedTitle}>
              {exit.retainedText}
            </span>
          ) : null}
          <button
            type="button"
            data-reload-controls=""
            onClick={() =>
              this.setState((s) => ({
                failed: false,
                generation: s.generation + 1,
              }))
            }
            style={linkButton}
          >
            {this.props.reloadText}
          </button>
          {exit ? (
            <button
              type="button"
              data-review-changes=""
              title={exit.title}
              onClick={exit.run}
              style={linkButton}
            >
              {exit.label}
            </button>
          ) : null}
        </span>
      );
    // Empty, the control drew nothing: control-bar.css hides its field,
    // the label with it.
    return (
      <span
        key={this.state.generation}
        data-bar-control=""
        className="pg-bar-control"
      >
        {this.props.children}
      </span>
    );
  }
}

/** The recovery exit for the active edit context: leaving it goes through
 *  the context's exit resolver (editor ADR 1214), which keeps its work or
 *  asks first; nothing is discarded unasked. */
function useRecoveryExit(): RecoveryExit | null {
  const strings = useStrings();
  const contexts = useOptionalEditContextStack();
  const active = contexts?.active ?? null;
  if (!contexts || !active) return null;
  const context = active.label;
  return {
    context,
    retainedText: strings.t(M.retained),
    retainedTitle: strings.t(M.retainedTitle, { context }),
    label: strings.t(M.reviewChanges),
    title: strings.t(M.reviewChangesTitle, { context }),
    run: () => void contexts.leaveTo(contexts.stack.length - 1, "breadcrumb"),
  };
}

// ── one control, one group ───────────────────────────────────────────

function ControlView({
  control,
  context,
  placement,
  compact,
}: {
  control: ControlContribution;
  context: string;
  placement: "bar" | "more";
  compact: boolean;
}) {
  const Render = control.render;
  if (Render)
    return <Render context={context} placement={placement} compact={compact} />;
  if (control.property)
    return (
      <BarPropertyField
        control={control}
        context={context}
        placement={placement}
      />
    );
  if (control.command) return <BarCommandButton control={control} />;
  return <span data-control-id={control.id}>{control.label}</span>;
}

/** The context a control is drawn for: the most specific it applies in. */
function contextFor(
  control: ControlContribution,
  contexts: readonly string[],
): string {
  return contexts.find((c) => control.contexts.includes(c)) ?? contexts[0]!;
}

function BarGroup({
  view,
  mode,
  contexts,
  placement,
  only,
  onOpenLabel,
}: {
  view: BarGroupView;
  mode: BarMode;
  contexts: readonly string[];
  placement: "bar" | "more";
  /** Draw only these controls (a compact group's parts in More). */
  only?: readonly string[];
  onOpenLabel?: () => void;
}) {
  const strings = useStrings();
  const registries = useRegistries();
  const exit = useRecoveryExit();
  const hides = view.layout.compact?.hides ?? [];
  const controls = only
    ? view.controls.filter((c) => only.includes(c.id))
    : mode === "compact"
      ? view.controls.filter((c) => !hides.includes(c.id))
      : view.controls;
  const detail = view.layout.detail;
  const detailButton = detail ? (
    <button
      type="button"
      className="pg-bar-detail"
      data-bar-detail={detail.panel}
      aria-label={strings.t(M.detail, { name: view.label })}
      title={strings.t(M.detail, { name: view.label })}
      onClick={() =>
        void registries.commands.invoke(`paged.panel.show.${detail.panel}`)
      }
    >
      <Icon name="ui-detail" size={12} />
    </button>
  ) : null;
  if (mode === "label") {
    // Buttons hold no value to sum up: the short form is the group's name.
    const named = controls.some((c) => c.property) ? undefined : view.label;
    return (
      <div
        role="group"
        aria-label={view.label}
        data-bar-entry={view.id}
        data-bar-mode="label"
        className="pg-bar-group"
      >
        <span className="pg-bar-field">
          <span className="pg-bar-label">
            <span className="pg-bar-label-name">{view.label}</span>
            {detailButton}
          </span>
          <button
            type="button"
            className="pg-bar-button"
            data-bar-label-open={view.id}
            aria-label={named}
            title={named}
            onClick={onOpenLabel}
          >
            <BarGroupSummary controls={controls} contexts={contexts} />
          </button>
        </span>
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label={view.label}
      data-bar-entry={view.id}
      data-bar-mode={mode}
      data-bar-pinned={view.pinned ? "" : undefined}
      className={placement === "more" ? undefined : "pg-bar-group"}
      style={placement === "more" ? moreGroupStyle : undefined}
    >
      {controls.map((c, i) => (
        <BarField key={c.id} control={c} detail={i === 0 ? detailButton : null}>
          <ControlBoundary
            id={c.id}
            failedText={strings.t(M.failed)}
            unavailableText={strings.t(M.unavailable)}
            reloadText={strings.t(M.reload)}
            exit={exit}
          >
            <ControlView
              control={c}
              context={contextFor(c, contexts)}
              placement={placement}
              compact={mode === "compact"}
            />
          </ControlBoundary>
        </BarField>
      ))}
    </div>
  );
}

/** A press on a control's name puts the focus in it, a typed value selected
 *  (the brief's §32, Ready): the name stands above the control, so no label
 *  element joins them. */
function focusControl(name: Element): void {
  const control = name
    .closest("[data-bar-field]")
    ?.querySelector<HTMLElement>(
      "[data-bar-control] :is(input, select):not(:disabled)",
    );
  control?.focus();
  if (control instanceof HTMLInputElement) control.select();
}

/** One control under its label; the group's ↗ ends its first label. */
function BarField({
  control,
  detail,
  children,
}: {
  control: ControlContribution;
  detail: ReactNode;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // A command's button says its own name, and so may what a control draws
  // (the Bleed switch): the row above it stays, empty, so the button stands
  // on the line of the others.
  const [drawsName, setDrawsName] = useState(false);
  const readName = (field: HTMLElement | null) => {
    if (!field) return;
    const drawn = field.querySelector("[data-bar-control]")?.textContent;
    setDrawsName(drawn?.trim() === control.label);
  };
  const saysItself =
    drawsName ||
    (control.type === "action" && !!control.command && !control.render);
  return (
    <span ref={readName} data-bar-field={control.id} className="pg-bar-field">
      <span className="pg-bar-label">
        <span
          className="pg-bar-label-name"
          onClick={(e) => focusControl(e.currentTarget)}
        >
          {saysItself ? null : control.label}
        </span>
        <span ref={setSlot} style={{ display: "contents" }} />
        {detail}
      </span>
      <BarLabelSlot value={slot}>{children}</BarLabelSlot>
    </span>
  );
}

// ── More ──────────────────────────────────────────────────────────────

/** The id prefix of a group's offered controls (`bar-entries.ts`). */
const OFFERED = "offered:";

const matches = (c: ControlContribution, q: string) => {
  const needle = q.trim().toLowerCase();
  if (needle === "") return true;
  return [c.label, ...(c.aliases ?? [])].some((w) =>
    w.toLowerCase().includes(needle),
  );
};

const groupNamed = (view: BarGroupView, q: string) => {
  const needle = q.trim().toLowerCase();
  return needle !== "" && view.label.toLowerCase().includes(needle);
};

/** Whether a section of More holds one field of the section's own name: the
 *  field's label is enough. */
const namesItsOnlyField = (view: BarGroupView, ids: readonly string[]) =>
  ids.length === 1 &&
  view.controls.find((c) => c.id === ids[0])?.label === view.label;

function MorePopover({
  layout,
  views,
  contexts,
  query,
  setQuery,
  onCustomize,
  onDone,
}: {
  layout: BarLayout;
  views: readonly BarGroupView[];
  contexts: readonly string[];
  query: string;
  setQuery: (q: string) => void;
  onCustomize: () => void;
  onDone: () => void;
}) {
  const strings = useStrings();
  const items: Array<{ view: BarGroupView; ids: string[]; whole: boolean }> =
    [];
  // What left the bar, and, once there is a query, the groups the bar
  // shows as their label: a label's summary opens More on the group's
  // name, and More's search finds their fields. In the bar's order.
  const labelled =
    query.trim() === ""
      ? []
      : layout.shown
          .filter((s) => s.mode === "label")
          .map((s) => ({
            id: s.id,
            controls:
              views.find((v) => v.id === s.id)?.controls.map((c) => c.id) ?? [],
            whole: true,
          }));
  const rank = (id: string) => views.findIndex((v) => v.id === id);
  const entries = [...layout.more, ...labelled].sort(
    (a, b) => rank(a.id) - rank(b.id),
  );
  for (const m of entries) {
    const view = views.find((v) => v.id === m.id);
    if (!view) continue;
    // A query that names the group finds all of it.
    const named = groupNamed(view, query);
    const ids = view.controls
      .filter((c) => m.controls.includes(c.id) && (named || matches(c, query)))
      .map((c) => c.id);
    if (ids.length === 0) continue;
    // A group's offered controls (priority 0) join the group's own
    // section when it is in More too: OpenType's ligatures, fractions and
    // ordinals read as one group (07.05).
    const host = view.id.startsWith(OFFERED)
      ? items.find((i) => i.view.id === view.id.slice(OFFERED.length))
      : undefined;
    if (host) {
      host.view = {
        ...host.view,
        controls: [
          ...host.view.controls,
          ...view.controls.filter((c) => ids.includes(c.id)),
        ],
      };
      host.ids.push(...ids);
      continue;
    }
    items.push({ view, ids, whole: m.whole });
  }
  return (
    <div
      data-more-popover=""
      role="dialog"
      aria-label={strings.t(M.moreTitle)}
      style={popoverStyle}
    >
      <input
        type="search"
        data-more-search=""
        aria-label={strings.t(M.findControl)}
        placeholder={strings.t(M.findControl)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={keepFieldKeys}
        className="pg-input"
      />
      {items.length === 0 ? (
        <span style={noteStyle}>{strings.t(M.noMatch)}</span>
      ) : (
        items.map(({ view, ids, whole }) => (
          <section key={view.id} data-more-entry={view.id}>
            {namesItsOnlyField(view, ids) ? null : (
              <div style={sectionLabel}>{view.label}</div>
            )}
            <BarGroup
              view={view}
              mode="full"
              contexts={contexts}
              placement="more"
              only={whole && query === "" ? undefined : ids}
            />
          </section>
        ))
      )}
      <div style={footerStyle}>
        <button type="button" onClick={onCustomize} style={linkButton}>
          {strings.t(M.customize)}…
        </button>
        <button
          type="button"
          data-more-done=""
          onClick={onDone}
          style={linkButton}
        >
          {strings.t(M.done)}
        </button>
      </div>
    </div>
  );
}

/** What kind of target the chip names: objects are objects in a module's
 *  document too. */
const targetContext = (bar: BarContexts): string =>
  (bar.selectionCount > 0 &&
    bar.contexts.find((c) => c.startsWith(LAYOUT_CONTEXT))) ||
  bar.primary;

// ── Customize (07.06) ────────────────────────────────────────────────

interface ContextTitles {
  mode(id: string): string | undefined;
  /** A module's own context, by the name it gave it. */
  module(type: string): string | undefined;
}

function contextName(
  strings: ReturnType<typeof useStrings>,
  context: string,
  titles: ContextTitles,
): string {
  switch (context) {
    case BAR_CONTEXT.empty:
      return strings.t(M.ctxEmpty);
    case BAR_CONTEXT.opening:
      return strings.t(M.ctxOpening);
    case BAR_CONTEXT.document:
      return strings.t(M.ctxDocument);
    case BAR_CONTEXT.object:
      return strings.t(M.ctxObject);
    case BAR_CONTEXT.locked:
      return strings.t(M.ctxLocked);
    case BAR_CONTEXT.text:
      return strings.t(M.ctxText);
    case BAR_CONTEXT.cell:
      return strings.t(M.ctxCell);
    case BAR_CONTEXT.cellRange:
      return strings.t(M.ctxCellRange);
    case BAR_CONTEXT.loaded:
      return strings.t(M.ctxLoaded);
    case BAR_CONTEXT.thread:
      return strings.t(M.ctxThread);
    default:
      if (context.startsWith(MODE_PREFIX))
        return strings.t(M.ctxMode, {
          mode:
            titles.mode(context.slice(MODE_PREFIX.length)) ??
            context.slice(MODE_PREFIX.length),
        });
      return context.startsWith(`${LAYOUT_CONTEXT}tool:`)
        ? strings.t(M.ctxTool)
        : (titles.module(context) ?? context);
  }
}

const MODE_PREFIX = `${LAYOUT_CONTEXT}mode:`;

/** The names of workflow modes and modules' contexts, from their
 *  registries, read through views. */
function useContextTitles(): ContextTitles {
  const registries = useRegistries();
  const modes = useRegistryView(registries.modes);
  const contexts = useRegistryView(registries.editContexts);
  return {
    mode: (id) => modes.list().find((m) => m.id === id)?.title,
    module(type) {
      const known = contexts.get(type);
      return known && contextLabel(known);
    },
  };
}

/** One arrangement Customize can change: the primary context's, or the
 *  workspace's beside it. */
interface Arrangeable {
  context: string;
  candidates: readonly ControlContribution[];
  pins: readonly string[];
}

function CustomizePopover({
  arrangeable,
  views,
  onDone,
  surface = "popover",
}: {
  /** The primary context's first; the workspace's after it, if any. */
  arrangeable: readonly Arrangeable[];
  views: readonly BarGroupView[];
  onDone?: () => void;
  surface?: "popover" | "panel";
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const titles = useContextTitles();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const target =
    arrangeable.find((a) => a.context === chosen) ?? arrangeable[0]!;
  const { context, candidates, pins } = target;
  const primary = target === arrangeable[0];
  const name = contextName(strings, context, titles);
  const placed = views.filter(
    (v) =>
      !v.id.startsWith(OFFERED) &&
      (primary ? v.keptIn === undefined : v.keptIn === context),
  );
  const order = placed.map((v) => v.id);
  const found =
    query.trim() === ""
      ? []
      : candidates.filter((c) => !pins.includes(c.id) && matches(c, query));
  return (
    <div
      data-customize-popover={surface === "popover" ? "" : undefined}
      data-customize-panel={surface === "panel" ? "" : undefined}
      data-customize-context={context}
      role={surface === "popover" ? "dialog" : "group"}
      aria-label={strings.t(M.customizeTitle)}
      style={surface === "popover" ? popoverStyle : panelStyle}
    >
      {arrangeable.length > 1 ? (
        <div
          role="radiogroup"
          aria-label={strings.t(M.customizeFor)}
          style={{ display: "flex", gap: 4 }}
        >
          {arrangeable.map((a) => (
            <button
              key={a.context}
              type="button"
              role="radio"
              aria-checked={a === target}
              data-customize-choose={a.context}
              onClick={() => setChosen(a.context)}
              style={{
                ...linkButton,
                ...(a === target ? { fontWeight: 600 } : {}),
              }}
            >
              {contextName(strings, a.context, titles)}
            </button>
          ))}
        </div>
      ) : null}
      <div style={sectionLabel}>{strings.t(M.when, { context: name })}</div>
      <input
        type="search"
        data-customize-search=""
        aria-label={strings.t(M.findControl)}
        placeholder={strings.t(M.findControl)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={keepFieldKeys}
        className="pg-input"
      />
      {found.map((c) => (
        <div key={c.id} data-customize-found={c.id} style={rowStyle}>
          <span>{c.label}</span>
          <button
            type="button"
            data-pin-control={c.id}
            aria-label={strings.t(M.pinName, { name: c.label })}
            onClick={() => pinControl(scope, context, c.id)}
            style={linkButton}
          >
            {strings.t(M.pin)}
          </button>
        </div>
      ))}
      {found.length > 0 ? (
        <span style={noteStyle}>{strings.t(M.pinNote)}</span>
      ) : null}
      <div style={sectionLabel}>{strings.t(M.visible)}</div>
      <ol data-customize-order="" style={listStyle}>
        {placed.map((v, i) => (
          <li key={v.id} data-customize-entry={v.id} style={rowStyle}>
            <span>
              {v.label} · {i + 1}
            </span>
            <span style={{ display: "inline-flex", gap: 2 }}>
              <button
                type="button"
                data-move-up={v.id}
                aria-label={strings.t(M.moveUp, { name: v.label })}
                disabled={i === 0}
                onClick={() =>
                  orderBar(scope, context, moveEntry(order, v.id, -1))
                }
                style={iconButton}
              >
                <Icon name="ui-arrow-up" size={12} />
              </button>
              <button
                type="button"
                data-move-down={v.id}
                aria-label={strings.t(M.moveDown, { name: v.label })}
                disabled={i === placed.length - 1}
                onClick={() =>
                  orderBar(scope, context, moveEntry(order, v.id, 1))
                }
                style={iconButton}
              >
                <Icon name="ui-arrow-down" size={12} />
              </button>
              {v.pinned ? (
                <button
                  type="button"
                  data-unpin={v.controls[0]!.id}
                  aria-label={strings.t(M.unpin, { name: v.label })}
                  onClick={() =>
                    unpinControl(scope, context, v.controls[0]!.id)
                  }
                  style={iconButton}
                >
                  <Icon name="ui-x" size={12} />
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      <div style={footerStyle}>
        <button
          type="button"
          data-reset-bar={context}
          onClick={() => resetBar(scope, context)}
          style={linkButton}
        >
          {strings.t(M.resetBar, { context: name })}
        </button>
        {onDone ? (
          <button
            type="button"
            data-customize-done=""
            onClick={onDone}
            style={linkButton}
          >
            {strings.t(M.done)}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ── the bar ───────────────────────────────────────────────────────────

/** Whether a field inside `root` holds a value it cannot take. */
function holdsInvalid(root: Element | null): boolean {
  return !!root?.querySelector('[aria-invalid="true"]');
}

export interface ControlBarProps {
  /** The width to allocate, when the host knows it (an embedding, a
   *  test); otherwise the bar measures itself. */
  width?: number;
}

/** The editor's feature rules, followed: a pin that names a feature the
 *  editor forbids leaves the bar, as its field leaves search. */
function useFeatureGate(features: FeatureStore): {
  isEnabled(id: FeatureId): boolean;
} {
  const rules = useSyncExternalStore(
    (listener) => {
      const sub = features.onChange(listener);
      return () => sub.dispose();
    },
    () => features.rules(),
    () => features.rules(),
  );
  return { isEnabled: (id) => rules !== null && features.isEnabled(id) };
}

/** The bar takes search's pins (the pin door, `state/bar-pins.ts`): a
 *  path a control is contributed for pins that control, any other path
 *  pins the inspector's field for it, with its label. Either keeps the
 *  features the pin names; a pin the editor does not offer is refused. */
function useTakesPins(): void {
  const scope = useEditorScope();
  const registries = useRegistries();
  useEffect(() => {
    const reg = pinDoorOf(scope).register((pin) => {
      if (!pinOffered(pin, registries.features)) return;
      const context = pin.context.startsWith(LAYOUT_CONTEXT)
        ? pin.context
        : `${LAYOUT_CONTEXT}${pin.context}`;
      const control = registries.controls
        .list()
        .find((c) => c.property === pin.control && appliesIn(c, [context]));
      const features = pin.features ? { features: pin.features } : {};
      if (control) pinControl(scope, context, control.id, features);
      else
        pinControl(scope, context, propertyPinId(pin.control), {
          label: pin.label,
          ...features,
        });
    });
    return () => reg.dispose();
  }, [scope, registries]);
}

/** What the bar offers in the current contexts: the applicable, available
 *  controls, the groups, the legacy strips and this context's
 *  arrangement, as group views. The bar and Customize read the same. */
function useBarOffer() {
  const registries = useRegistries();
  const controls = useRegistryView(registries.controls);
  const groups = useRegistryView(registries.controlGroups);
  const legacy = useRegistryView(registries.controlBarGroups);
  const bar = useBarContexts();
  const gate = useFeatureGate(registries.features);
  const prefs = offeredPrefs(useBarPrefs(bar.primary), gate);
  // The workspace's arrangement, beside the primary's (read always; used
  // while a workspace adds its context).
  const modePrefs = offeredPrefs(useBarPrefs(bar.mode ?? bar.primary), gate);
  const offer = {
    contexts: bar.contexts,
    controls: controls.list().filter(
      (c) =>
        !c.availability ||
        c.availability({
          contexts: bar.contexts,
          selectionCount: bar.selectionCount,
          editContext: bar.editContext,
        }).available,
    ),
    groups: groups.list(),
    legacy: legacy.forContext(bar.editContext),
    prefs,
    ...(bar.mode ? { secondary: { context: bar.mode, prefs: modePrefs } } : {}),
  };
  const views = barGroupViews(offer);
  const applicable = applicableControls(offer);
  const candidates = applicable.filter((c) => appliesIn(c, [bar.primary]));
  const arrangeable: Arrangeable[] = [
    { context: bar.primary, candidates, pins: prefs.pins },
    ...(bar.mode
      ? [
          {
            context: bar.mode,
            candidates: applicable.filter((c) => appliesIn(c, [bar.mode!])),
            pins: modePrefs.pins,
          },
        ]
      : []),
  ];
  return { bar, prefs, views, arrangeable };
}

/** Customize the toolbar outside the bar: the `paged.control` panel
 *  (study 22.05), the same rows, pins and order as the bar's Customize. */
export function CustomizeBar() {
  const { views, arrangeable } = useBarOffer();
  return (
    <CustomizePopover arrangeable={arrangeable} views={views} surface="panel" />
  );
}

/** The control bar (editor ADR 1254). */
export function ControlBar({ width: fixedWidth }: ControlBarProps = {}) {
  const strings = useStrings();
  useTakesPins();
  // The tool in hand's options are controls of its context (editor ADR 1255).
  useToolOptionControls();
  useViewToolControls();
  const { bar, prefs, views, arrangeable } = useBarOffer();
  const titles = useContextTitles();
  const [measure] = useState(createLabelMeasure);
  const entries = views.map((v) => barEntryOf(v, measure));

  const rootRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLSpanElement>(null);
  const [measured, setMeasured] = useState({ width: 0, start: START_DEFAULT });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const read = () => {
      const width = el.clientWidth;
      const target = startRef.current;
      // Nothing to name there (an application's text): no width is kept.
      const start =
        target?.childElementCount === 0
          ? 0
          : target?.offsetWidth || START_DEFAULT;
      setMeasured({ width, start });
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (startRef.current) ro.observe(startRef.current);
    return () => ro.disconnect();
  }, []);

  const [held, setHeld] = useState<BarLayout | null>(null);
  const [active, setActive] = useState<{
    entry: string;
    control: string;
  } | null>(null);
  const [panel, setPanel] = useState<"more" | "customize" | null>(null);
  const [query, setQuery] = useState("");
  // Escape in a field of More reverts it and lets it go: More stays open,
  // the focus on its trigger, so a second Escape closes it.
  const escapingInMore = useRef(false);

  const width =
    fixedWidth ??
    (measured.width > 0 ? measured.width : Number.MAX_SAFE_INTEGER);
  // What each entry needs is an estimate until it is drawn, then what it
  // took: a group is as wide as its values (a font's name, a missing
  // font's notice), and a coarse pointer's controls are wider.
  const drawnFor = `${bar.contexts.join(" ")}|${entries.map((e) => e.id).join(" ")}`;
  const [drawn, setDrawn] = useState<DrawnWidths>({ for: "", px: {} });
  const taken = drawn.for === drawnFor ? drawn.px : NOTHING_DRAWN;
  const allocation = {
    entries: entries.map((e) => asDrawn(e, taken)),
    fixed: measured.start + BAR_PADDING + CUSTOMIZE_WIDTH,
    more: MORE_WIDTH,
    gap: 0,
    ordered: prefs.order !== undefined,
  };
  // The workspace allocator asks this allocator what goes to More
  // (`bar-allocation.ts`): published while the bar is mounted.
  const scope = useEditorScope();
  useLayoutEffect(() => publishWorkspaceBar(scope, allocation));
  useLayoutEffect(() => () => publishWorkspaceBar(scope, null), [scope]);
  const layout = allocateBar({
    ...allocation,
    width,
    active: active?.entry ?? null,
    freeze: held !== null,
    previous: held,
  });

  const { frozen } = layout;
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || frozen) return;
    const read = () => {
      const px: Record<string, number> = {};
      for (const node of el.querySelectorAll<HTMLElement>(
        ":scope > [data-bar-entry]",
      ))
        if (node.offsetWidth > 0)
          px[`${node.dataset.barEntry} ${node.dataset.barMode}`] =
            node.offsetWidth;
      setDrawn((was) => {
        const kept = was.for === drawnFor ? was.px : NOTHING_DRAWN;
        return Object.entries(px).every(([k, w]) => kept[k] === w)
          ? was
          : { for: drawnFor, px: { ...kept, ...px } };
      });
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    // A value read later makes its group wider.
    const ro = new ResizeObserver(read);
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [drawnFor, frozen, layout.shown.length]);

  // The field being edited moved into More (07.05): open More and give it
  // the focus back there; its draft is the same draft.
  const activeControl = active?.control ?? null;
  const onBar =
    activeControl !== null &&
    layout.shown.some((s) => {
      const view = views.find((v) => v.id === s.id);
      const hidden =
        s.mode === "compact"
          ? (view?.layout.compact?.hides ?? [])
          : s.mode === "label"
            ? (view?.controls.map((c) => c.id) ?? [])
            : [];
      return (
        !!view?.controls.some((c) => c.id === activeControl) &&
        !hidden.includes(activeControl)
      );
    });
  const displaced = activeControl !== null && !onBar;
  const moreOpen = panel === "more" || (displaced && panel === null);
  useEffect(() => {
    if (!displaced || activeControl === null) return;
    const target = rootRef.current?.querySelector<HTMLElement>(
      `[data-more-popover] [data-bar-field="${CSS.escape(activeControl)}"] [data-bar-control] :is(input, select, button)`,
    );
    if (target && document.activeElement !== target) target.focus();
  }, [displaced, activeControl]);

  const displacedControls = layout.more.flatMap((m) => {
    const view = views.find((v) => v.id === m.id);
    return view?.controls.filter((c) => m.controls.includes(c.id)) ?? [];
  });
  // "Customize" under its glyph, where nothing had to leave for it.
  const roomForWord =
    layout.more.length === 0 && layout.used + CUSTOMIZE_WORD <= width;

  // Pointer down holds the arrangement until it is released anywhere.
  useEffect(() => {
    if (held === null) return;
    const release = () => {
      const focusInField =
        rootRef.current?.contains(document.activeElement) &&
        (document.activeElement as HTMLElement | null)?.matches?.(
          "input, select, textarea",
        );
      if (!focusInField && panel === null) setHeld(null);
    };
    window.addEventListener("pointerup", release);
    return () => window.removeEventListener("pointerup", release);
  }, [held, panel]);

  // Outside a popover's field, a press closes it; never while a field in
  // it holds an invalid value.
  useEffect(() => {
    if (!moreOpen && panel === null) return;
    const onDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (!root || root.contains(e.target as Node)) return;
      if (holdsInvalid(root.querySelector("[data-more-popover]"))) return;
      setPanel(null);
      setHeld(null);
      setActive(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [panel, moreOpen]);

  const open = (which: "more" | "customize" | null) => {
    setPanel(which);
    setQuery("");
    setHeld(which === null ? null : layout);
    if (which === null) setActive(null);
  };

  return (
    <div
      ref={rootRef}
      role="toolbar"
      aria-label={strings.t(M.label)}
      data-paged-control-bar=""
      data-bar-context={bar.primary}
      data-bar-contexts={bar.contexts.join(" ")}
      data-bar-frozen={layout.frozen ? "" : undefined}
      data-bar-overflow={layout.overflow ? "" : undefined}
      onPointerDownCapture={() => {
        if (held === null) setHeld(layout);
      }}
      onFocusCapture={(e) => {
        const field = (e.target as HTMLElement).closest?.("[data-bar-field]");
        const entry = (e.target as HTMLElement).closest?.("[data-bar-entry]");
        const control = field?.getAttribute("data-bar-field") ?? null;
        const entryId = entry?.getAttribute("data-bar-entry") ?? null;
        if (control && entryId) {
          setActive({ entry: entryId, control });
          if (
            (e.target as HTMLElement).matches("input, select, textarea") &&
            held === null
          )
            setHeld(layout);
        }
      }}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && rootRef.current?.contains(next)) return;
        setActive(null);
        if (escapingInMore.current) {
          escapingInMore.current = false;
          setPanel("more");
          const trigger =
            rootRef.current?.querySelector<HTMLElement>("[data-bar-more]");
          queueMicrotask(() => trigger?.focus());
          return;
        }
        if (panel === null) setHeld(null);
      }}
      onKeyDownCapture={(e) => {
        const t = e.target as HTMLElement;
        escapingInMore.current =
          e.key === "Escape" &&
          moreOpen &&
          t.matches("input") &&
          !!t.closest("[data-more-popover] [data-bar-field]");
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || (panel === null && !moreOpen)) return;
        const t = e.target as HTMLElement;
        // A field's own Escape reverts its draft first.
        if (t.matches("input") && t.closest("[data-bar-field]")) return;
        e.stopPropagation();
        open(null);
      }}
      className="pg-bar"
    >
      <span ref={startRef} className="pg-bar-start">
        <BarTarget context={contextName(strings, targetContext(bar), titles)} />
        {/* The local overrides whose field is in More, so none goes unseen
            however narrow the bar (09.75); a field on the bar says it
            itself. An application's document has no layout styles to
            differ from. */}
        {applicationOf(scope) ? null : (
          <BarLocalChanges
            controls={displacedControls}
            contexts={bar.contexts}
          />
        )}
      </span>
      {layout.shown.map((s) => {
        const view = views.find((v) => v.id === s.id)!;
        return (
          <BarGroup
            key={s.id}
            view={view}
            mode={s.mode}
            contexts={bar.contexts}
            placement="bar"
            onOpenLabel={() => {
              open("more");
              setQuery(view.label);
            }}
          />
        );
      })}
      <span className="pg-bar-end">
        {layout.more.length > 0 ? (
          <button
            type="button"
            className="pg-bar-button"
            data-quiet=""
            data-bar-more=""
            data-more-count={layout.moreCount}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => open(moreOpen ? null : "more")}
          >
            {strings.t(M.moreCount, { count: layout.moreCount })}
            <Icon name="ui-chevron-down" size={13} />
          </button>
        ) : null}
        <button
          type="button"
          className="pg-bar-customize"
          data-bar-customize=""
          aria-haspopup="dialog"
          aria-expanded={panel === "customize"}
          aria-label={strings.t(M.customizeTitle)}
          title={strings.t(M.customizeTitle)}
          onClick={() => open(panel === "customize" ? null : "customize")}
        >
          <Icon name="ui-sliders" size={16} />
          {roomForWord ? <span>{strings.t(M.customize)}</span> : null}
        </button>
      </span>
      {moreOpen ? (
        <MorePopover
          layout={layout}
          views={views}
          contexts={bar.contexts}
          query={query}
          setQuery={setQuery}
          onCustomize={() => open("customize")}
          onDone={() => open(null)}
        />
      ) : null}
      {panel === "customize" ? (
        <CustomizePopover
          arrangeable={arrangeable}
          views={views}
          onDone={() => open(null)}
        />
      ) : null}
    </div>
  );
}

// ── styles ────────────────────────────────────────────────────────────

const moreGroupStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-end",
  gap: 6,
};

const iconButton: React.CSSProperties = {
  width: 24,
  height: 24,
  padding: 0,
  border: "none",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--chrome-icon)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  flexShrink: 0,
};

const linkButton: React.CSSProperties = {
  padding: "2px 6px",
  border: "none",
  background: "transparent",
  color: "var(--pg-link)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

const panelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  fontSize: "var(--dock-text)",
  color: "var(--pg-fg)",
};

const popoverStyle: React.CSSProperties = {
  position: "absolute",
  top: "100%",
  right: 8,
  zIndex: 40,
  width: 360,
  maxHeight: 480,
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  borderRadius: "var(--radius-lg, 8px)",
  border: "1px solid var(--chrome-border)",
  background: "var(--pg-bar)",
  boxShadow: "var(--shadow-popover, 0 8px 24px rgba(0,0,0,.18))",
};

const sectionLabel: React.CSSProperties = {
  fontSize: "var(--dock-text)",
  fontWeight: 600,
};

const noteStyle: React.CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};

const footerStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  paddingTop: 4,
  borderTop: "1px solid var(--chrome-divider)",
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  fontSize: "var(--dock-text)",
};

const listStyle: React.CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

const failedStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  color: "var(--pg-warning-fg)",
  fontSize: "var(--dock-text-2)",
};
