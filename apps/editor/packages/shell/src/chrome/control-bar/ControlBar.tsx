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
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { barPinsOf as pinDoorOf, pinOffered } from "../../state/bar-pins";
import type { FeatureId, FeatureStore } from "../../state/features";
import { CONTROL_BAR as M } from "./messages";
import { publishWorkspaceBar } from "./bar-allocation";
import { allocateBar, type BarLayout, type BarMode } from "./bar-layout";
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
import { BarLocalChanges } from "./LocalChanges";
import { BarGroupSummary } from "./BarSummary";
import { BarTarget } from "./BarTarget";
import { FrameLevelControl } from "../FrameLevelControl";
import { BAR_CONTEXT, LAYOUT_CONTEXT, useBarContexts } from "./contexts";
import { useToolOptionControls } from "./tool-options";
import { useViewToolControls } from "./view-tool";

/** The fixed items (target chip, Customize) until measured. */
const FIXED_DEFAULT = 300;
const MORE_WIDTH = 88;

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
    // Empty, the control drew nothing: globals.css hides its field, the
    // label with it.
    return (
      <span
        key={this.state.generation}
        data-bar-control=""
        style={{ display: "contents" }}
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
      data-bar-detail={detail.panel}
      aria-label={strings.t(M.detail, { name: view.label })}
      title={strings.t(M.detail, { name: view.label })}
      onClick={() =>
        void registries.commands.invoke(`paged.panel.show.${detail.panel}`)
      }
      style={iconButton}
    >
      <Icon name="ui-detail" size={12} />
    </button>
  ) : null;
  if (mode === "label")
    return (
      <div
        role="group"
        aria-label={view.label}
        data-bar-entry={view.id}
        data-bar-mode="label"
        style={groupStyle}
      >
        <span style={fieldColumn}>
          <span style={labelStyle}>{view.label}</span>
          <button
            type="button"
            data-bar-label-open={view.id}
            onClick={onOpenLabel}
            style={labelButton}
          >
            <BarGroupSummary controls={controls} contexts={contexts} />
          </button>
        </span>
        {detailButton}
      </div>
    );
  return (
    <div
      role="group"
      aria-label={view.label}
      data-bar-entry={view.id}
      data-bar-mode={mode}
      data-bar-pinned={view.pinned ? "" : undefined}
      style={placement === "more" ? moreGroupStyle : groupStyle}
    >
      {controls.map((c) => (
        <span key={c.id} data-bar-field={c.id} style={fieldColumn}>
          <span style={labelStyle}>{c.label}</span>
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
        </span>
      ))}
      {detailButton}
    </div>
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
  for (const m of layout.more) {
    const view = views.find((v) => v.id === m.id);
    if (!view) continue;
    const ids = view.controls
      .filter((c) => m.controls.includes(c.id) && matches(c, query))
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
        onKeyDown={(e) => e.stopPropagation()}
        style={searchStyle}
      />
      {items.length === 0 ? (
        <span style={noteStyle}>{strings.t(M.noMatch)}</span>
      ) : (
        items.map(({ view, ids, whole }) => (
          <section key={view.id} data-more-entry={view.id}>
            <div style={sectionLabel}>{view.label}</div>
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

// ── Customize (07.06) ────────────────────────────────────────────────

function contextName(
  strings: ReturnType<typeof useStrings>,
  context: string,
  modeTitle?: (id: string) => string | undefined,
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
            modeTitle?.(context.slice(MODE_PREFIX.length)) ??
            context.slice(MODE_PREFIX.length),
        });
      return context.startsWith(`${LAYOUT_CONTEXT}tool:`)
        ? strings.t(M.ctxTool)
        : context;
  }
}

const MODE_PREFIX = `${LAYOUT_CONTEXT}mode:`;

/** A workflow mode's title, from the modes registry, read through a view. */
function useModeTitle(): (id: string) => string | undefined {
  const modes = useRegistryView(useRegistries().modes);
  return (id) => modes.list().find((m) => m.id === id)?.title;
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
  const modeTitle = useModeTitle();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const target =
    arrangeable.find((a) => a.context === chosen) ?? arrangeable[0]!;
  const { context, candidates, pins } = target;
  const primary = target === arrangeable[0];
  const name = contextName(strings, context, modeTitle);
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
              {contextName(strings, a.context, modeTitle)}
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
        onKeyDown={(e) => e.stopPropagation()}
        style={searchStyle}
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
  const [measure] = useState(createLabelMeasure);
  const entries = views.map((v) => barEntryOf(v, measure));

  const rootRef = useRef<HTMLDivElement>(null);
  const fixedRef = useRef<HTMLSpanElement>(null);
  const [measured, setMeasured] = useState({ width: 0, fixed: FIXED_DEFAULT });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const read = () => {
      const width = el.clientWidth;
      const fixed = fixedRef.current?.offsetWidth ?? 0;
      setMeasured({ width, fixed: fixed > 0 ? fixed : FIXED_DEFAULT });
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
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
  // The entries' widths are estimates (a group's summary is as long as its
  // values, a coarse pointer's controls are wider). Where the bar as drawn
  // runs past its edge, what it lacks is taken off the room and it is
  // allocated again, until it fits or nothing else can give way.
  const drawnFor = `${width}|${bar.contexts.join(" ")}|${entries.map((e) => e.id).join(" ")}`;
  const [lacking, setLacking] = useState({ for: "", px: 0 });
  const lacks = lacking.for === drawnFor ? lacking.px : 0;
  const allocation = {
    entries,
    fixed: measured.fixed + 16 + lacks,
    more: MORE_WIDTH,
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

  const settled = layout.overflow || layout.frozen;
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || settled) return;
    const read = () => {
      const over = el.scrollWidth - el.clientWidth;
      if (over > 1) setLacking({ for: drawnFor, px: lacks + over });
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    // A value read later makes its group wider.
    const ro = new ResizeObserver(read);
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [drawnFor, lacks, settled, layout.shown.length]);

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
      `[data-more-popover] [data-bar-field="${CSS.escape(activeControl)}"] :is(input, select, button)`,
    );
    if (target && document.activeElement !== target) target.focus();
  }, [displaced, activeControl]);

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
      style={barStyle}
    >
      <span ref={fixedRef} style={{ display: "contents" }}>
        <BarTarget />
        {/* The local overrides, readable however narrow the bar (09.75). */}
        <BarLocalChanges
          controls={views.flatMap((v) => v.controls)}
          contexts={bar.contexts}
        />
        {/* Frame · Content · Edit for a picture frame or content a module
            owns (editor ADR 1215); a text frame's switch is the chip's. */}
        <FrameLevelControl />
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
      <span style={{ flex: 1 }} />
      {layout.more.length > 0 ? (
        <button
          type="button"
          data-bar-more=""
          data-more-count={layout.moreCount}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => open(moreOpen ? null : "more")}
          style={moreButton}
        >
          {strings.t(M.moreCount, { count: layout.moreCount })}
        </button>
      ) : null}
      <button
        type="button"
        data-bar-customize=""
        aria-haspopup="dialog"
        aria-expanded={panel === "customize"}
        aria-label={strings.t(M.customizeTitle)}
        title={strings.t(M.customizeTitle)}
        onClick={() => open(panel === "customize" ? null : "customize")}
        style={iconButton}
      >
        <Icon name="ui-sliders" size={14} />
      </button>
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

const barStyle: React.CSSProperties = {
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: 8,
  minHeight: "var(--density-bar-h, 76px)",
  padding: "0 8px",
  background: "var(--pg-bar)",
  color: "var(--pg-fg)",
  overflowX: "clip",
  fontFamily: "var(--font-sans)",
};

const groupStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "flex-end",
  gap: 6,
  flexShrink: 0,
  paddingRight: 8,
  borderRight: "1px solid var(--chrome-divider)",
};

const moreGroupStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-end",
  gap: 6,
};

const fieldColumn: React.CSSProperties = {
  display: "inline-flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
};

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 500,
  lineHeight: "14px",
  color: "var(--pg-muted-fg)",
  whiteSpace: "nowrap",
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

const moreButton: React.CSSProperties = {
  height: 26,
  padding: "0 10px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-md)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  whiteSpace: "nowrap",
  flexShrink: 0,
  cursor: "pointer",
};

const labelButton: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontSize: 12,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

const linkButton: React.CSSProperties = {
  padding: "2px 6px",
  border: "none",
  background: "transparent",
  color: "var(--pg-link)",
  fontSize: 12,
  cursor: "pointer",
};

const panelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: 10,
  fontSize: 12,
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

const searchStyle: React.CSSProperties = {
  height: 28,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-md)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontSize: 12,
};

const sectionLabel: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "var(--pg-muted-fg)",
};

const noteStyle: React.CSSProperties = {
  fontSize: 11.5,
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
  fontSize: 12,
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
  fontSize: 11.5,
};
