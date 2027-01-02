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

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useStrings } from "@paged-media/strings";
import { applicabilityOf, applicabilityStyle } from "../applicability";
import { Deferred } from "../ContainedError";
import { lazyPart } from "../lazy-part";

import { useRegistries } from "../../state/registries-context";
import { useRegistryView } from "../../state/live";
import { useEditContextStack } from "../../state/edit-context-stack";
import {
  CONTEXT_SHARED_TOOL_IDS,
  VIEW_TOOL_IDS,
  toolStaysInContext,
  useTool,
} from "../../state/tool-context";
import { useRovingFocus } from "../../focus/roving-focus";
import type { ToolContribution, ToolGroupId } from "../../registries/tool";
import { useChromeRegions } from "../../state/chrome-regions";
import { TOOL_RAIL } from "../messages";
import { usePortalContainer } from "../../state/editor-root";
import { Icon } from "../../icons";
import { flyoutPlacement, popoverAnchor } from "./RailTooltip";
import { useEditorScope } from "../../state/editor-scope";
import { useEscapeHandler } from "../../interaction/escape-arbiter";
import {
  deriveClusters,
  deriveSections,
  isInert,
  isPlanned,
  readLastUsed,
  TOOL_RAIL_LAST_USED_SETTING,
  writeLastUsed,
  type SlotModel,
} from "./model";
import {
  DEFAULT_RAIL_LAYOUT,
  arrangeRail,
  familyNamer,
  pinnedToolOf,
  railFaceOf,
  readRailPrefs,
  toolPin,
  TOOL_RAIL_PREFS_SETTING,
  writeRailPrefs,
  type RailFamilies,
  type RailPrefs,
} from "./arrangement";
import { useTouchSized } from "../../state/compact";
import { useRailTooltip } from "./RailTooltip";
import { ToolSlot } from "./ToolSlot";
import {
  railStyle,
  railToolsStyle,
  railToolbarStyle,
  clusterStyle,
  footScrollStyle,
  footStyle,
  dividerStyle,
  allToolsStyle,
  DIVIDER_HEIGHT,
  SINGLE_RAIL_WIDTH,
  railRows,
  singleClusterStyle,
  slotPitch,
} from "./styles";

// All tools and Customize (editor ADR 1255), loaded when first opened.
const AllTools = lazyPart(() => import("./AllTools"));
/** The tallest All tools stands, where the window has the room. */
const ALL_TOOLS_MAX_HEIGHT = 640;
// A torn-off group's palette, loaded at the first tear-off.
const FloatingToolPalette = lazyPart(() =>
  import("./FloatingPalette").then((m) => ({
    default: m.FloatingToolPalette,
  })),
);

// Concept 1 (T4) — the left tool rail. Shell CHROME, rendered as a
// sibling of the docks, NOT a dock panel: fixed, not
// floatable/serializable. Derives its slots purely from
// `ToolRegistry.groups()` (one slot per flyout group), laid out two
// to a row and grouped into named CLUSTERS (`ToolClusterId`) with a
// divider between them. Reads/writes the effective tool via the
// ToolContext stack. Zero hardcoded tools.
//
// Why two columns and clusters: with the plugins loaded the rail holds
// ~40 slots, and one column of them is twice the height of a laptop
// viewport — half the toolbox scrolled out of sight, raster and vector
// tools interleaved by section. Two columns fit it; clusters say what
// each run of tools is for.
//
// Honest stubs — a contribution with `status: "planned"` has no slot
// (ADR 207, amendment of 2026-12-18): All tools lists it, inert, under
// "Unavailable in this build", instead of a slot that accepts a click
// and then does nothing.
//
// Editor ADR 1255 — the rail's arrangement (arrangement.ts): one column
// (Direct Layout) or two (Expanded), the user's pins in their order, a
// temporary slot for the tool in hand when it is not pinned, and on a
// short rail the Selection slot and the tool in hand first. A slot's
// flyout is its family's card; All tools (AllTools.tsx, loaded on first
// open) is the inventory and Customize.
//
// The pieces: the model (model.ts), a slot and its flyout (ToolSlot.tsx;
// the flyout's items and the family card, SlotFlyout.tsx and
// family-card.ts, load on demand), a torn-off group (FloatingPalette.tsx,
// on demand), the tooltip (RailTooltip.tsx) and the inline styles
// (styles.ts).

export function ToolRail({
  foot,
  footEnd,
  hostToolIds,
  height: fixedHeight,
}: {
  /** The controls under the tools. A foot that would draw nothing is not
   *  passed: the rail rules off what it is given. */
  foot?: ReactNode;
  /** What stays at the bottom of the foot while the rest of it scrolls;
   *  like the foot, passed only when it draws something. */
  footEnd?: ReactNode;
  /** The height the tools have, when the caller knows it (a test);
   *  otherwise measured. */
  height?: number;
  /** The tools the HOST registered (the built-ins). Every other tool came
   *  from a plugin bundle; one that a bundle's edit context claims in its
   *  `toolIds` is a frame tool and shows only inside that frame. Absent ⇒
   *  no tool is treated as a plugin's (nothing is hidden). */
  hostToolIds?: ReadonlySet<string>;
}) {
  const portalContainer = usePortalContainer();
  const strings = useStrings();
  const registries = useRegistries();
  const chrome = useChromeRegions();
  const { effectiveTool, setBaseTool, toolState } = useTool();

  // Re-derive when the tool or edit-context registry changes (bundles
  // add/remove tools; a context's `toolIds` decide undeclared clusters):
  // both are read through views that change with their contents
  // (state/live.ts, ADR 229).
  const tools = useRegistryView(registries.tools);
  const contextRegistry = useRegistryView(registries.editContexts);

  // A planned tool has no slot (ADR 207, amendment of 2026-12-18): All
  // tools lists it, inert, under "Unavailable in this build".
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const sections = useMemo(() => {
    const groups = new Map<ToolGroupId, ToolContribution[]>();
    for (const [group, members] of tools.groups()) {
      const ready = members.filter((m) => !isPlanned(m));
      if (ready.length > 0) groups.set(group, ready);
    }
    return deriveSections(groups);
  }, [tools]);
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const clusters = useMemo(
    () => deriveClusters(sections, contextRegistry.list()),
    [sections, contextRegistry],
  );
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const clusterOf = useMemo(() => {
    const m = new Map<ToolGroupId, string>();
    for (const c of clusters) for (const s of c.slots) m.set(s.group, c.label);
    return m;
  }, [clusters]);

  const tooltip = useRailTooltip();
  // F-49 (ADR 234) — the tools are ONE tab stop: Tab lands on the tool in
  // hand, the arrows walk the rail, Enter or Space picks. The foot (fill,
  // stroke, proof, screen mode) is a second group.
  const toolsRoving = useRovingFocus({
    orientation: "both",
    // All tools is the run's last stop (editor ADR 1255).
    items: "[data-tool-slot], [data-all-tools-open]",
  });
  const footRoving = useRovingFocus({ orientation: "both", items: "button" });

  // Per-group "last used" face tool. Seeded from the group default;
  // updated whenever a member of the group becomes effective (click,
  // flyout pick, or shortcut). Persisted in localStorage so the rail
  // faces survive a reload, alongside the dock layout.
  const scope = useEditorScope();
  const [lastUsed, setLastUsed] = useState<Record<ToolGroupId, string>>(() =>
    readLastUsed(scope),
  );
  // Faces reset in Settings ▸ Stored choices show their group defaults
  // again; the rail's own writes are not news to it (a storage that
  // refuses would read back no faces).
  const writing = useRef(false);
  useEffect(() => {
    writing.current = true;
    writeLastUsed(scope, lastUsed);
    writing.current = false;
  }, [lastUsed, scope]);
  useEffect(
    () =>
      TOOL_RAIL_LAST_USED_SETTING.subscribe(scope, () => {
        if (!writing.current) setLastUsed(readLastUsed(scope));
      }),
    [scope],
  );

  // The arrangement the user saved (layout, pins, what a family opens
  // with); Settings ▸ Stored choices may reset it.
  const [prefs, setPrefs] = useState<RailPrefs>(() => readRailPrefs(scope));
  useEffect(
    () =>
      TOOL_RAIL_PREFS_SETTING.subscribe(scope, () =>
        setPrefs(readRailPrefs(scope)),
      ),
    [scope],
  );
  const layout = prefs.layout ?? DEFAULT_RAIL_LAYOUT;
  const [allToolsAt, setAllToolsAt] = useState<
    ({ left: number } & ReturnType<typeof flyoutPlacement>) | null
  >(null);
  const allToolsRef = useRef<HTMLButtonElement | null>(null);
  const openAllTools = () => {
    const at = popoverAnchor(allToolsRef.current);
    const box = allToolsRef.current?.getBoundingClientRect();
    tooltip.hide();
    // The button ends the rail, low in the window: the panel opens up from
    // it there, as a slot's flyout does, and never runs past the edge.
    setAllToolsAt({
      left: at?.left ?? 72,
      ...flyoutPlacement(box ?? { top: 48, bottom: 48 }, window.innerHeight),
    });
  };

  // Escape closes All tools wherever the focus is (a click leaves it on the
  // button that opened it); focus inside the dialog returns to that button.
  useEscapeHandler({
    id: "paged.toolRail.allTools",
    tier: "menu",
    enabled: allToolsAt !== null,
    isActive: () => true,
    resolve: () => {
      const inside =
        document.activeElement?.closest("[data-all-tools]") != null;
      setAllToolsAt(null);
      if (inside) allToolsRef.current?.focus();
    },
  });

  // How many slots fit: the tools' measured height, in rows of slots.
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState(0);
  useLayoutEffect(() => {
    const el = toolsRef.current;
    if (!el || fixedHeight !== undefined) return;
    const read = () => setMeasured(el.clientHeight);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fixedHeight]);

  // T8 v2 — torn-off flyouts: group → floating-palette position. The
  // palette is just another projection of the group, so the data model
  // is untouched; closing it returns the group to the rail slot.
  const [tornOff, setTornOff] = useState<
    Record<ToolGroupId, { x: number; y: number }>
  >({});
  const tearOff = (group: ToolGroupId, pos: { x: number; y: number }) => {
    setTornOff((prev) => ({ ...prev, [group]: pos }));
  };
  const moveTearOff = (group: ToolGroupId, pos: { x: number; y: number }) => {
    setTornOff((prev) => ({ ...prev, [group]: pos }));
  };
  const closeTearOff = (group: ToolGroupId) => {
    setTornOff((prev) => {
      const next = { ...prev };
      delete next[group];
      return next;
    });
  };

  // Index tool id → group so an effective-tool change can promote the
  // right slot face.
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const groupOf = useMemo(() => {
    const m = new Map<string, ToolGroupId>();
    for (const sec of sections)
      for (const slot of sec.slots)
        for (const member of slot.members) m.set(member.id, slot.group);
    return m;
  }, [sections]);

  // The effective tool is its group's face (set while rendering, React's
  // "storing information from previous renders": no frame shows the old
  // face).
  const effectiveGroup = groupOf.get(effectiveTool);
  if (effectiveGroup && lastUsed[effectiveGroup] !== effectiveTool) {
    setLastUsed({ ...lastUsed, [effectiveGroup]: effectiveTool });
  }

  // K-1 residual closed — an active edit context that declares `toolIds`
  // restricts the rail: every other tool renders dimmed. Picking a dimmed
  // tool is NOT trapped: it COMMITS the context first (the same gentle
  // path as a press outside the frame), then activates — so the rail
  // doubles as an exit, never a dead end. No restriction (empty/absent
  // toolIds, e.g. the sheet grid session) leaves the rail untouched.
  const editContexts = useEditContextStack();
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const restrictedTools = useMemo(() => {
    // `null` (nothing declared) leaves the rail untouched; a DECLARED
    // list restricts to it, and a declared EMPTY list restricts to
    // nothing — every tool greys, and picking one is still the exit.
    const ids = editContexts.active?.toolIds;
    if (!ids) return null;
    // The host tools that work on the frame being edited stay (ADR 311); a
    // context that is the whole document has the view tools for its own.
    const shared = editContexts.active?.stays
      ? VIEW_TOOL_IDS
      : CONTEXT_SHARED_TOOL_IDS;
    return new Set([...ids, ...shared]);
  }, [editContexts.active]);

  const pick = (tool: ToolContribution) => {
    // Honest stub — the click is acknowledged by the disabled
    // affordance, never by a tool switch that then does nothing.
    if (isInert(tool)) return;
    // Hand and Zoom look at the context's content; they never leave it.
    // Another tool leaves through the exit resolver (ADR 1214): the work
    // is kept, or — a dirty context whose module asks to be asked — the
    // user decides first, and the tool is picked only once it has left.
    const contextTools = editContexts.active?.toolIds;
    if (contextTools && !toolStaysInContext(tool.id, contextTools)) {
      const leaving = editContexts.leave("tool-pick");
      if (leaving.outcome === "asking") {
        void leaving.done.then((left) => {
          if (!left) return;
          setLastUsed((prev) => ({ ...prev, [tool.group]: tool.id }));
          setBaseTool(tool.id);
        });
        return;
      }
    }
    setLastUsed((prev) => ({ ...prev, [tool.group]: tool.id }));
    setBaseTool(tool.id);
  };

  // Plugin FRAME tools — contributed by a bundle (not the host) and
  // claimed by one of its edit contexts' `toolIds`, i.e. tools that work
  // only inside that plugin's frame (the raster brushes inside an
  // image). Outside every context they leave the rail; inside their
  // context the restriction below shows them. The tool in hand is never
  // hidden, whichever way it was picked (shortcut, command palette).
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const frameTools = useMemo(() => {
    const ids = new Set<string>();
    if (!hostToolIds) return ids;
    for (const ctx of contextRegistry.list())
      for (const id of ctx.toolIds ?? []) if (!hostToolIds.has(id)) ids.add(id);
    return ids;
  }, [hostToolIds, contextRegistry]);

  // The editor profile's tool rail (docs/composable-editor.md §5.2): the
  // tools it offers. A slot stays while one of its members is kept.
  const features = useRegistryView(registries.features);
  const offersAllTools = features.allows("chrome", "all-tools");
  const keptTools = new Set(
    tools
      .list()
      .map((t) => t.id as string)
      .filter((id) => chrome.offersTool(id) && features.allows("tool", id)),
  );
  // The tool a slot shows: never one the profile, the features or the
  // build leave out (Direct Layout 07.07).
  const usable = (tool: ToolContribution) => keptTools.has(tool.id);
  // Inside a context that restricts the rail, a slot shows a member that
  // works there: Draw's Anchors and paths shows Add Anchor Point inside a
  // vector graphic even when Curvature was last used on the page.
  const faceToolOf = (slot: SlotModel): ToolContribution =>
    railFaceOf(slot, {
      lastUsed: lastUsed[slot.group],
      usable: restrictedTools
        ? (tool) => usable(tool) && restrictedTools.has(tool.id)
        : usable,
      opensWith: prefs.opensWith,
    });
  const slotVisible = (slot: SlotModel): boolean => {
    // The tool in hand always shows; one held for a moment (Cmd for Direct
    // Selection) only where the rail has it, so no slot comes and goes with
    // the key.
    if (
      slot.members.some(
        (m) =>
          m.id === effectiveTool &&
          (m.id === toolState.base || keptTools.has(m.id)),
      )
    )
      return true;
    if (!slot.members.some((m) => keptTools.has(m.id))) return false;
    const face = faceToolOf(slot);
    if (restrictedTools)
      return applicabilityStyle(
        applicabilityOf({
          exists: true,
          appliesHere: restrictedTools.has(face.id),
          id: face.id,
        }),
        "palette",
      ).visible;
    // A slot is a frame slot when every tool it offers is a plugin tool
    // an edit context claims: the image's families leave the rail outside
    // the image. A slot that also holds tools for the page stays (Draw's
    // Anchors and paths: its anchor tools work inside a vector graphic,
    // Curvature and Lasso Select on the page).
    const offered = slot.members.filter((m) => keptTools.has(m.id));
    const frameSlot = offered.every(
      (m) => frameTools.has(m.id) && !hostToolIds?.has(m.id),
    );
    return !frameSlot;
  };

  // What the rail draws (editor ADR 1255): the pins in their order, or
  // every slot; the tool in hand's slot when it is not pinned, for now;
  // and on a short rail the Selection slot, the tool in hand and All
  // tools first, then the tools of the context entered.
  const runs = clusters
    .map((c) => c.slots.filter(slotVisible))
    .filter((slots) => slots.length > 0);
  const visibleSlots = runs.flat();
  const columns = layout === "single" ? 1 : 2;
  const pitch = slotPitch(useTouchSized());
  // What the dividers between the clusters take of the height.
  const dividers = DIVIDER_HEIGHT * (prefs.pins ? 0 : runs.length - 1);
  // The height of every slot (the pins and the tool in hand) and All tools.
  const wanted =
    dividers +
    pitch *
      ((offersAllTools ? 1 : 0) +
        (prefs.pins
          ? Math.ceil((prefs.pins.length + 1) / columns)
          : runs.reduce(
              (n, slots) => n + Math.ceil(slots.length / columns),
              0,
            )));
  const height = fixedHeight ?? measured;
  const baseGroup = groupOf.get(toolState.base) ?? null;
  const contextTools = editContexts.active?.toolIds;
  const own = new Set(
    contextTools?.length
      ? visibleSlots
          .filter((s) => contextTools.includes(faceToolOf(s).id))
          .map((s) => s.group)
      : [],
  );
  const arrangement = arrangeRail({
    slots: visibleSlots,
    pins: prefs.pins,
    active: groupOf.get(effectiveTool) ?? baseGroup,
    picked: baseGroup,
    activeTool: groupOf.has(effectiveTool) ? effectiveTool : toolState.base,
    pickedTool: toolState.base,
    own,
    // Unmeasured (no layout yet): everything. Two rows always fit
    // (`railRows`, styles.ts). Without All tools nothing lists a slot a
    // short rail leaves out, so every slot stays and the tools scroll.
    capacity:
      height > 0 && offersAllTools
        ? Math.max(2, Math.floor((height - dividers) / pitch)) * columns
        : Infinity,
  });
  const drawn = new Set(arrangement.slots.map((s) => s.group));
  // The slot that shows the tool in hand: the tool's own when it is
  // pinned alone (Direct Layout 10.10), else its family's.
  const activeSlot = drawn.has(toolPin(effectiveTool))
    ? toolPin(effectiveTool)
    : groupOf.get(effectiveTool);
  // A floating palette is a family's: a tool pinned alone tears off its
  // family.
  const tearOffSlot = (group: ToolGroupId, pos: { x: number; y: number }) => {
    const tool = pinnedToolOf(group);
    tearOff(tool === null ? group : (groupOf.get(tool) ?? group), pos);
  };
  // A cluster whose every slot is hidden drops out whole, so it leaves
  // no orphaned divider behind. Pinned, the rail is the pins' one run.
  const visibleClusters = prefs.pins
    ? [
        {
          cluster: "pinned",
          label: strings.t(TOOL_RAIL.pinned),
          slots: arrangement.slots.filter(
            (s) => s.group !== arrangement.temporary,
          ),
        },
        ...arrangement.slots
          .filter((s) => s.group === arrangement.temporary)
          .map((s) => ({
            cluster: "temporary",
            label: clusterOf.get(s.group) ?? "",
            slots: [s],
          })),
      ].filter((c) => c.slots.length > 0)
    : clusters
        .map((c) => ({
          ...c,
          slots: c.slots.filter((s) => drawn.has(s.group)),
        }))
        .filter((c) => c.slots.length > 0);

  // The family cards and the All tools inventory, over the tools the user
  // can use, in rail order.
  const allSlots = sections.flatMap((sec) => sec.slots);
  const families: RailFamilies = {
    tools: allSlots.flatMap((slot) => slot.members),
    familyOf: familyNamer(allSlots),
    usable,
  };

  return (
    <nav
      style={{
        ...railStyle,
        ...(layout === "single" ? { width: SINGLE_RAIL_WIDTH } : {}),
        gridTemplateRows: railRows(pitch, wanted, {
          foot: foot != null,
          end: footEnd != null,
        }),
      }}
      aria-label={strings.t(TOOL_RAIL.tools)}
      data-tool-rail="ready"
      data-rail-layout={layout}
      data-rail-pinned={prefs.pins ? "" : undefined}
    >
      {/* On a short window the foot (fill/stroke, proof, screen mode)
       *  gives way first and scrolls, then the tools do (`railRows`). */}
      <div
        role="toolbar"
        aria-label={strings.t(TOOL_RAIL.tools)}
        aria-orientation="vertical"
        style={railToolbarStyle}
        {...toolsRoving}
      >
        <div ref={toolsRef} style={railToolsStyle} onScroll={tooltip.hide}>
          {visibleClusters.map((c, i) => (
            <div
              key={c.cluster}
              role="group"
              aria-label={c.label}
              data-tool-cluster={c.cluster}
            >
              {i > 0 && <div style={dividerStyle} aria-hidden />}
              <div style={columns === 1 ? singleClusterStyle : clusterStyle}>
                {c.slots.map((slot) => (
                  <ToolSlot
                    key={slot.group}
                    slot={slot}
                    face={faceToolOf(slot)}
                    families={families}
                    temporary={slot.group === arrangement.temporary}
                    onEditTools={offersAllTools ? openAllTools : undefined}
                    activeGroup={activeSlot}
                    effectiveTool={effectiveTool}
                    restricted={restrictedTools}
                    onPick={pick}
                    onTearOff={tearOffSlot}
                    onHint={(tool, anchor) =>
                      tooltip.show({
                        tool,
                        cluster: clusterOf.get(slot.group),
                        more: slot.members.filter(
                          (m) => m.id !== tool.id && !isPlanned(m),
                        ).length,
                        anchor,
                      })
                    }
                    onUnhint={tooltip.hide}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        {offersAllTools && (
          <button
            ref={allToolsRef}
            type="button"
            data-all-tools-open=""
            data-rail-hidden={arrangement.hidden || undefined}
            aria-label={
              arrangement.hidden > 0
                ? strings.t(TOOL_RAIL.allToolsHidden, {
                    count: arrangement.hidden,
                  })
                : strings.t(TOOL_RAIL.allTools)
            }
            title={strings.t(TOOL_RAIL.allTools)}
            aria-haspopup="dialog"
            aria-expanded={allToolsAt !== null}
            onClick={() => (allToolsAt ? setAllToolsAt(null) : openAllTools())}
            style={allToolsStyle}
          >
            <Icon name="ui-dots" size={16} />
          </button>
        )}
      </div>
      {tooltip.node}
      {offersAllTools &&
        allToolsAt &&
        createPortal(
          <Deferred onFailed={() => setAllToolsAt(null)}>
            <AllTools
              allSlots={allSlots}
              tools={tools.list()}
              usable={usable}
              slots={visibleSlots}
              faceOf={faceToolOf}
              prefs={prefs}
              effectiveTool={effectiveTool}
              onPick={(tool) => {
                setAllToolsAt(null);
                pick(tool);
              }}
              onSave={(next) => {
                writeRailPrefs(scope, next);
                setPrefs(next);
                setAllToolsAt(null);
              }}
              onReset={() => {
                TOOL_RAIL_PREFS_SETTING.clear(scope);
                setPrefs({});
                setAllToolsAt(null);
              }}
              onClose={() => {
                setAllToolsAt(null);
                allToolsRef.current?.focus();
              }}
              style={{
                ...allToolsAt,
                maxHeight: Math.min(ALL_TOOLS_MAX_HEIGHT, allToolsAt.maxHeight),
              }}
            />
          </Deferred>,
          portalContainer ?? document.body,
        )}
      {(foot != null || footEnd != null) && (
        <div
          role="toolbar"
          aria-label={strings.t(TOOL_RAIL.foot)}
          aria-orientation="vertical"
          style={footStyle}
          {...footRoving}
        >
          {foot != null && (
            <div style={footScrollStyle}>
              <div style={dividerStyle} aria-hidden />
              {foot}
            </div>
          )}
          {footEnd}
        </div>
      )}

      {/* T8 v2 — floating palettes for torn-off groups. */}
      {Object.entries(tornOff).map(([group, pos]) => {
        const slot = sections
          .flatMap((s) => s.slots)
          .find((s) => s.group === group);
        if (!slot) return null;
        return createPortal(
          <Deferred key={group} onFailed={() => closeTearOff(group)}>
            <FloatingToolPalette
              slot={slot}
              pos={pos}
              effectiveTool={effectiveTool}
              onPick={pick}
              onMove={(p) => moveTearOff(group, p)}
              onClose={() => closeTearOff(group)}
            />
          </Deferred>,
          portalContainer ?? document.body,
        );
      })}
    </nav>
  );
}
