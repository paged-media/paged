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

// All tools (editor ADR 1255; Direct Layout 07.07, 10.06 and 10.10): every
// family the rail offers, by sub-section, to pick a tool from, pin its slot
// or pin the tool alone (one liquify brush, say);
// the rail's layout (one column or Expanded), its pins and their order,
// what a family opens with; and the tools this build lists but cannot
// run, inert. Loaded when first opened: the rail draws without it.

import { useState, type CSSProperties } from "react";
import { useStrings } from "@paged-media/strings";
import { KitSelect } from "@paged-media/ui";

import { Icon } from "../../icons";
import type { ToolContribution } from "../../registries/tool";
import { TOOL_RAIL } from "../messages";
import {
  DEFAULT_RAIL_LAYOUT,
  pinSlotOf,
  toolPin,
  type RailLayout,
  type RailOpensWith,
  type RailPrefs,
} from "./arrangement";
import { railInventory } from "./family-card";
import { formatShortcut, type SlotModel } from "./model";
import { SlotGlyph } from "./ToolSlot";

export interface AllToolsProps {
  /** Every slot of the rail, drawn or not, in rail order: its families
   *  are the inventory. */
  allSlots: readonly SlotModel[];
  /** Every registered tool, the planned ones too. */
  tools: readonly ToolContribution[];
  usable: (tool: ToolContribution) => boolean;
  /** The slots the user can pin, in rail order. */
  slots: readonly SlotModel[];
  faceOf: (slot: SlotModel) => ToolContribution;
  prefs: RailPrefs;
  effectiveTool: string;
  onPick: (tool: ToolContribution) => void;
  onSave: (prefs: RailPrefs) => void;
  onReset: () => void;
  onClose: () => void;
  style?: CSSProperties;
}

const matches = (tool: ToolContribution, query: string) =>
  query === "" ||
  tool.title.toLowerCase().includes(query) ||
  (tool.shortcut ?? "").toLowerCase() === query;

export default function AllTools({
  allSlots,
  tools,
  usable,
  slots,
  faceOf,
  prefs,
  effectiveTool,
  onPick,
  onSave,
  onReset,
  onClose,
  style,
}: AllToolsProps) {
  const strings = useStrings();
  const t = strings.t;
  const { families, planned } = railInventory(allSlots, tools, usable);
  // A draft until Save pins: the rail does not move while the user works.
  const [layout, setLayout] = useState<RailLayout>(
    prefs.layout ?? DEFAULT_RAIL_LAYOUT,
  );
  const [opensWith, setOpensWith] = useState<RailOpensWith>(
    prefs.opensWith ?? "lastUsed",
  );
  const [pins, setPins] = useState<string[]>(() =>
    prefs.pins
      ? prefs.pins.filter((g) => pinSlotOf(g, slots) !== undefined)
      : slots.map((s) => s.group),
  );
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const slotOf = (group: string) => pinSlotOf(group, slots);
  /** A tool shares its slot with others: it can be pinned alone. */
  const shares = (tool: ToolContribution) =>
    (slots.find((s) => s.group === tool.group)?.members.length ?? 0) > 1;
  const togglePin = (group: string) =>
    setPins((p) =>
      p.includes(group) ? p.filter((g) => g !== group) : [...p, group],
    );
  const move = (group: string, by: -1 | 1) =>
    setPins((p) => {
      const at = p.indexOf(group);
      const to = at + by;
      if (at < 0 || to < 0 || to >= p.length) return p;
      const next = [...p];
      next.splice(at, 1);
      next.splice(to, 0, group);
      return next;
    });

  const shown = families
    .map((f) => ({
      ...f,
      sections: f.sections
        .map((s) => ({ ...s, tools: s.tools.filter((x) => matches(x, q)) }))
        .filter((s) => s.tools.length > 0),
    }))
    .filter((f) => f.sections.length > 0);
  const plannedShown = planned.filter((x) => matches(x, q));

  return (
    <div
      role="dialog"
      aria-label={t(TOOL_RAIL.allTools)}
      data-all-tools=""
      style={{ ...panelStyle, ...style }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div style={headStyle}>
        <span style={titleStyle}>{t(TOOL_RAIL.allTools)}</span>
        <button
          type="button"
          aria-label={t(TOOL_RAIL.close)}
          data-all-tools-close=""
          onClick={onClose}
          style={ghostStyle}
        >
          <Icon name="ui-x" size={14} />
        </button>
      </div>
      <div role="radiogroup" aria-label={t(TOOL_RAIL.layout)} style={rowStyle}>
        {(["single", "expanded"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={layout === value}
            data-rail-layout={value}
            onClick={() => setLayout(value)}
            style={layout === value ? segmentOnStyle : segmentStyle}
          >
            {t(
              value === "single"
                ? TOOL_RAIL.layoutSingle
                : TOOL_RAIL.layoutExpanded,
            )}
          </button>
        ))}
      </div>
      <input
        type="search"
        aria-label={t(TOOL_RAIL.find)}
        placeholder={t(TOOL_RAIL.find)}
        data-all-tools-search=""
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={searchStyle}
      />
      <div style={scrollStyle}>
        <section aria-label={t(TOOL_RAIL.pinned)} data-rail-pins="">
          <h3 style={sectionStyle}>{t(TOOL_RAIL.pinned)}</h3>
          {pins.map((group, i) => {
            const slot = slotOf(group);
            if (!slot) return null;
            const face = faceOf(slot);
            return (
              <div key={group} data-rail-pin={group} style={pinRowStyle}>
                <SlotGlyph tool={face} />
                <span style={labelStyle}>{face.title}</span>
                {face.shortcut && (
                  <span style={keyStyle}>{formatShortcut(face.shortcut)}</span>
                )}
                <button
                  type="button"
                  aria-label={t(TOOL_RAIL.moveUp, { tool: face.title })}
                  data-rail-pin-up={group}
                  disabled={i === 0}
                  onClick={() => move(group, -1)}
                  style={ghostStyle}
                >
                  <Icon name="ui-arrow-up" size={14} />
                </button>
                <button
                  type="button"
                  aria-label={t(TOOL_RAIL.moveDown, { tool: face.title })}
                  data-rail-pin-down={group}
                  disabled={i === pins.length - 1}
                  onClick={() => move(group, 1)}
                  style={ghostStyle}
                >
                  <Icon name="ui-arrow-down" size={14} />
                </button>
                <button
                  type="button"
                  aria-label={t(TOOL_RAIL.unpin, { tool: face.title })}
                  data-rail-unpin={group}
                  onClick={() => togglePin(group)}
                  style={ghostStyle}
                >
                  <Icon name="ui-x" size={14} />
                </button>
              </div>
            );
          })}
        </section>
        <label style={rowStyle}>
          <span style={labelStyle}>{t(TOOL_RAIL.opensWith)}</span>
          <KitSelect
            data-rail-opens-with=""
            aria-label={t(TOOL_RAIL.opensWith)}
            value={opensWith}
            onChange={(e) => setOpensWith(e.target.value as RailOpensWith)}
          >
            <option value="lastUsed">{t(TOOL_RAIL.opensLastUsed)}</option>
            <option value="default">{t(TOOL_RAIL.opensDefault)}</option>
          </KitSelect>
        </label>
        {shown.map((family) => (
          <section
            key={family.family}
            aria-label={family.family}
            data-all-tools-family={family.family}
          >
            <h3 style={sectionStyle}>
              {t(TOOL_RAIL.familyCard, {
                family: family.family,
                count: family.count,
              })}
            </h3>
            {family.sections.map((section) => (
              <div key={section.title ?? ""}>
                {section.title && (
                  <div style={subsectionStyle}>{section.title}</div>
                )}
                {section.tools.map((tool) => {
                  const pinned = pins.includes(tool.group);
                  const alone = toolPin(tool.id);
                  const pinnedAlone = pins.includes(alone);
                  return (
                    <div key={tool.id} style={pinRowStyle}>
                      <button
                        type="button"
                        data-all-tools-tool={tool.id}
                        aria-pressed={tool.id === effectiveTool}
                        onClick={() => onPick(tool)}
                        style={toolButtonStyle}
                      >
                        <SlotGlyph tool={tool} />
                        <span style={labelStyle}>{tool.title}</span>
                        {tool.shortcut && (
                          <span style={keyStyle}>
                            {formatShortcut(tool.shortcut)}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-pressed={pinned}
                        aria-label={t(
                          pinned ? TOOL_RAIL.unpin : TOOL_RAIL.pin,
                          { tool: tool.title },
                        )}
                        data-all-tools-pin={tool.group}
                        onClick={() => togglePin(tool.group)}
                        style={pinned ? pinOnStyle : ghostStyle}
                      >
                        <Icon name="ui-pin" size={14} />
                      </button>
                      {shares(tool) && (
                        <button
                          type="button"
                          aria-pressed={pinnedAlone}
                          aria-label={t(
                            pinnedAlone
                              ? TOOL_RAIL.unpinAlone
                              : TOOL_RAIL.pinAlone,
                            { tool: tool.title },
                          )}
                          data-all-tools-pin-tool={tool.id}
                          onClick={() => togglePin(alone)}
                          style={pinnedAlone ? pinOnStyle : ghostStyle}
                        >
                          <Icon name="ui-pin" size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {family.hint && (
              <p role="note" style={noteStyle}>
                {family.hint}
              </p>
            )}
          </section>
        ))}
        {plannedShown.length > 0 && (
          <section
            aria-label={t(TOOL_RAIL.unavailable)}
            data-all-tools-unavailable=""
          >
            <h3 style={sectionStyle}>{t(TOOL_RAIL.unavailable)}</h3>
            {plannedShown.map((tool) => (
              // No shortcut: a planned tool's key is reserved, not bound.
              <div
                key={tool.id}
                aria-disabled
                data-all-tools-planned={tool.id}
                style={{ ...pinRowStyle, opacity: 0.55 }}
              >
                <SlotGlyph tool={tool} />
                <span style={labelStyle}>{tool.title}</span>
              </div>
            ))}
          </section>
        )}
        {shown.length === 0 && plannedShown.length === 0 && (
          <p style={noteStyle}>{t(TOOL_RAIL.noMatch)}</p>
        )}
        <p role="note" style={noteStyle}>
          {t(TOOL_RAIL.shortWindows)}
        </p>
      </div>
      <div style={footStyle}>
        <button
          type="button"
          data-rail-reset=""
          onClick={onReset}
          style={secondaryStyle}
        >
          {t(TOOL_RAIL.resetRail)}
        </button>
        <button
          type="button"
          data-rail-save=""
          onClick={() => {
            const all = slots.map((s) => s.group);
            const same =
              pins.length === all.length && pins.every((g, i) => g === all[i]);
            onSave({
              layout,
              opensWith,
              // Every slot in the rail's own order is no pin at all: new
              // tools keep arriving on the rail.
              ...(same ? {} : { pins }),
            });
          }}
          style={primaryStyle}
        >
          {t(TOOL_RAIL.savePins)}
        </button>
      </div>
    </div>
  );
}

const panelStyle: CSSProperties = {
  position: "fixed",
  zIndex: 55,
  width: 300,
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 10,
  boxSizing: "border-box",
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-floating, var(--shadow-pop))",
  color: "var(--chrome-menu-text)",
  fontSize: "var(--dock-text)",
};
const headStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
};
const titleStyle: CSSProperties = {
  fontSize: "var(--dock-text)",
  fontWeight: 600,
};
const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
};
const scrollStyle: CSSProperties = {
  flex: "1 1 auto",
  minHeight: 0,
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: 6,
};
const sectionStyle: CSSProperties = {
  margin: "6px 0 2px",
  fontSize: "var(--dock-text-2)",
  fontWeight: 600,
  color: "var(--chrome-label)",
};
const subsectionStyle: CSSProperties = {
  margin: "4px 0 2px 4px",
  fontSize: "var(--dock-text-2)",
  color: "var(--chrome-label)",
};
const pinRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  minHeight: 26,
};
const labelStyle: CSSProperties = { flex: 1, fontSize: "var(--dock-text)" };
const keyStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};
const ghostStyle: CSSProperties = {
  minWidth: 22,
  height: 22,
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--chrome-label)",
  cursor: "pointer",
  padding: 0,
};
const pinOnStyle: CSSProperties = {
  ...ghostStyle,
  color: "var(--pg-tool-active-fg, var(--elevated))",
  background: "var(--pg-tool-active, var(--chrome-slot-active))",
};
const toolButtonStyle: CSSProperties = {
  flex: 1,
  display: "flex",
  alignItems: "center",
  gap: 8,
  height: 26,
  padding: "0 6px",
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
  textAlign: "left",
};
const segmentStyle: CSSProperties = {
  flex: 1,
  height: 26,
  border: "1px solid var(--chrome-divider)",
  borderRadius: 4,
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
  fontSize: "var(--dock-text)",
};
const segmentOnStyle: CSSProperties = {
  ...segmentStyle,
  background: "var(--pg-selected-ref, var(--chrome-slot-active))",
  color: "var(--pg-selected-ref-fg, var(--elevated))",
};
const searchStyle: CSSProperties = {
  height: 28,
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline, var(--chrome-divider))",
  borderRadius: 4,
  background: "var(--pg-field, transparent)",
  color: "inherit",
  fontSize: "var(--dock-text)",
};
const noteStyle: CSSProperties = {
  margin: "4px 0",
  fontSize: "var(--dock-text-2)",
  lineHeight: 1.4,
  color: "var(--chrome-label)",
};
const footStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
};
const secondaryStyle: CSSProperties = {
  height: 28,
  padding: "0 10px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: 4,
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
  fontSize: "var(--dock-text)",
};
const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "1px solid var(--pg-focus, var(--chrome-slot-active))",
  background: "var(--pg-focus, var(--chrome-slot-active))",
  color: "var(--pg-selected-ref-fg)",
};
