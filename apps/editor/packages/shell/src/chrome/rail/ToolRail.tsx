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

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStrings } from "@paged-media/strings";
import { applicabilityOf, applicabilityStyle } from "../applicability";

import { useRegistries } from "../../state/registries-context";
import { useRegistryView } from "../../state/live";
import { useEditContextStack } from "../../state/edit-context-stack";
import {
  CONTEXT_SHARED_TOOL_IDS,
  toolStaysInContext,
  useTool,
} from "../../state/tool-context";
import { useRovingFocus } from "../../focus/roving-focus";
import type { ToolContribution, ToolGroupId } from "../../registries/tool";
import { useChromeRegions } from "../../state/chrome-regions";
import { TOOL_RAIL } from "../messages";
import { usePortalContainer } from "../../state/editor-root";
import { useEditorScope } from "../../state/editor-scope";
import {
  deriveClusters,
  deriveSections,
  isPlanned,
  readLastUsed,
  TOOL_RAIL_LAST_USED_SETTING,
  writeLastUsed,
  type SlotModel,
} from "./model";
import { FloatingToolPalette } from "./FloatingPalette";
import { useRailTooltip } from "./RailTooltip";
import { ToolSlot } from "./ToolSlot";
import {
  railStyle,
  railToolsStyle,
  clusterStyle,
  footStyle,
  dividerStyle,
} from "./styles";

// Concept 1 (T4) — the left tool rail. Shell CHROME, rendered as a
// sibling of the cockpit layout, NOT a dock panel: fixed, not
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
// Honest stubs — a contribution with `status: "planned"` renders as a
// dimmed, non-activating entry (`data-tool-status="planned"`, tooltip
// "… — coming soon") instead of a slot that accepts a click and then
// does nothing. The silent no-op is worse than an empty rail: it reads
// as a bug in the user's own input. A planned tool also never takes
// the slot FACE while a working sibling exists.
//
// The pieces: the model (model.ts), a slot and its flyout (ToolSlot.tsx),
// a torn-off group (FloatingPalette.tsx), the tooltip (RailTooltip.tsx)
// and the inline styles (styles.ts).

export function ToolRail({
  foot,
  hostToolIds,
}: {
  foot?: ReactNode;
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
  const { effectiveTool, setBaseTool } = useTool();

  // Re-derive when the tool or edit-context registry changes (bundles
  // add/remove tools; a context's `toolIds` decide undeclared clusters):
  // both are read through views that change with their contents
  // (state/live.ts, ADR 229).
  const tools = useRegistryView(registries.tools);
  const contextRegistry = useRegistryView(registries.editContexts);

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const sections = useMemo(() => deriveSections(tools.groups()), [tools]);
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
    items: "[data-tool-slot]",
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

  useEffect(() => {
    const group = groupOf.get(effectiveTool);
    if (group && lastUsed[group] !== effectiveTool) {
      setLastUsed((prev) => ({ ...prev, [group]: effectiveTool }));
    }
  }, [effectiveTool, groupOf, lastUsed]);

  const faceToolOf = (slot: SlotModel): ToolContribution => {
    const id = lastUsed[slot.group];
    // `pick` refuses planned tools, so a planned id here can only be
    // stale localStorage (a tool that was live when it was parked).
    return (
      slot.members.find((m) => m.id === id && !isPlanned(m)) ?? slot.defaultTool
    );
  };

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
    // The host tools that work on the frame being edited stay (ADR 311).
    return ids ? new Set([...ids, ...CONTEXT_SHARED_TOOL_IDS]) : null;
  }, [editContexts.active]);

  const pick = (tool: ToolContribution) => {
    // Honest stub — the click is acknowledged by the disabled
    // affordance, never by a tool switch that then does nothing.
    if (isPlanned(tool)) return;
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
  const keptTools = new Set(
    tools
      .list()
      .map((t) => t.id as string)
      .filter((id) => chrome.offersTool(id) && features.allows("tool", id)),
  );
  const slotVisible = (slot: SlotModel): boolean => {
    if (slot.members.some((m) => m.id === effectiveTool)) return true;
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
    // A slot is a frame slot when one of its members is claimed and none
    // is the host's: a flyout of plugin tools follows its group, so a
    // member the context's list leaves out (polygonal lasso beside the
    // lasso) does not keep the slot on the rail by itself.
    const frameSlot =
      slot.members.some((m) => frameTools.has(m.id)) &&
      !slot.members.some((m) => hostToolIds?.has(m.id));
    return !frameSlot;
  };

  // A cluster whose every slot is hidden drops out whole, so it leaves
  // no orphaned divider behind.
  const visibleClusters = clusters
    .map((c) => ({ ...c, slots: c.slots.filter(slotVisible) }))
    .filter((c) => c.slots.length > 0);

  return (
    <nav
      style={railStyle}
      aria-label={strings.t(TOOL_RAIL.tools)}
      data-tool-rail="ready"
    >
      {/* The tools scroll on a short window; the foot (fill/stroke,
       *  proof, screen mode) stays pinned below them, never scrolled
       *  out of reach. */}
      <div
        role="toolbar"
        aria-label={strings.t(TOOL_RAIL.tools)}
        aria-orientation="vertical"
        style={railToolsStyle}
        onScroll={tooltip.hide}
        {...toolsRoving}
      >
        {visibleClusters.map((c, i) => (
          <div
            key={c.cluster}
            role="group"
            aria-label={c.label}
            data-tool-cluster={c.cluster}
          >
            {i > 0 && <div style={dividerStyle} aria-hidden />}
            <div style={clusterStyle}>
              {c.slots.map((slot) => (
                <ToolSlot
                  key={slot.group}
                  slot={slot}
                  face={faceToolOf(slot)}
                  activeGroup={groupOf.get(effectiveTool)}
                  effectiveTool={effectiveTool}
                  restricted={restrictedTools}
                  onPick={pick}
                  onTearOff={tearOff}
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
      {tooltip.node}
      {foot != null && (
        <div
          role="toolbar"
          aria-label={strings.t(TOOL_RAIL.foot)}
          aria-orientation="vertical"
          style={footStyle}
          {...footRoving}
        >
          <div style={dividerStyle} aria-hidden />
          {foot}
        </div>
      )}

      {/* T8 v2 — floating palettes for torn-off groups. */}
      {Object.entries(tornOff).map(([group, pos]) => {
        const slot = sections
          .flatMap((s) => s.slots)
          .find((s) => s.group === group);
        if (!slot) return null;
        return createPortal(
          <FloatingToolPalette
            key={group}
            slot={slot}
            pos={pos}
            effectiveTool={effectiveTool}
            onPick={pick}
            onMove={(p) => moveTearOff(group, p)}
            onClose={() => closeTearOff(group)}
          />,
          portalContainer ?? document.body,
        );
      })}
    </nav>
  );
}
