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

import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { useStrings } from "@paged-media/strings";
import { IconButton } from "@paged-media/panel-kit";
import type { ToolContribution } from "../../registries/tool";
import { TOOL_RAIL } from "../messages";
import { isPlanned, tooltipFor, type SlotModel } from "./model";
import { SlotGlyph } from "./ToolSlot";
import { slotStyle, plannedStyle, slotActiveStyle } from "./styles";

/**
 * T8 v2 — a torn-off flyout as a floating mini-toolbar: the same group
 * projection the rail slot renders, draggable by its grip, closable.
 * Loaded at the first tear-off (ToolRail.tsx).
 */
export function FloatingToolPalette({
  slot,
  pos,
  effectiveTool,
  onPick,
  onMove,
  onClose,
}: {
  slot: SlotModel;
  pos: { x: number; y: number };
  effectiveTool: string;
  onPick: (tool: ToolContribution) => void;
  onMove: (pos: { x: number; y: number }) => void;
  onClose: () => void;
}) {
  const strings = useStrings();
  const onGripDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY, origX: pos.x, origY: pos.y };
    const onWinMove = (ev: PointerEvent) => {
      onMove({
        x: start.origX + ev.clientX - start.x,
        y: start.origY + ev.clientY - start.y,
      });
    };
    const onWinUp = () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
    };
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
  };

  return (
    <div
      style={{ ...paletteStyle, left: pos.x, top: pos.y }}
      role="toolbar"
      aria-label={strings.t(TOOL_RAIL.groupTools, {
        tool: slot.defaultTool.title,
      })}
      data-tool-palette={slot.group}
    >
      <div style={paletteGripStyle} onPointerDown={onGripDown}>
        <span
          style={{ flex: 1, cursor: "grab", userSelect: "none" }}
          aria-hidden
        >
          ⠿
        </span>
        <IconButton
          label={strings.t(TOOL_RAIL.closePalette)}
          onClick={onClose}
          style={paletteCloseStyle}
          title={strings.t(TOOL_RAIL.closePalette)}
          data-tool-palette-close
        >
          ×
        </IconButton>
      </div>
      <div style={{ display: "flex", gap: 2, padding: 4 }}>
        {slot.members.map((m) => (
          <button
            key={m.id}
            type="button"
            title={tooltipFor(m)}
            data-tool={m.id}
            data-tool-status={isPlanned(m) ? "planned" : undefined}
            aria-disabled={isPlanned(m) ? true : undefined}
            onClick={() => onPick(m)}
            style={{
              ...(m.id === effectiveTool
                ? { ...slotStyle, ...slotActiveStyle }
                : slotStyle),
              ...(isPlanned(m) ? plannedStyle : null),
            }}
          >
            <SlotGlyph tool={m} />
          </button>
        ))}
      </div>
    </div>
  );
}

const paletteStyle: CSSProperties = {
  position: "fixed",
  zIndex: 60,
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
};

const paletteGripStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  height: 18,
  padding: "0 6px",
  borderBottom: "1px solid var(--chrome-border)",
  background: "var(--chrome-rail-bg)",
  borderTopLeftRadius: 6,
  borderTopRightRadius: 6,
  color: "var(--chrome-label)",
  fontSize: "var(--dock-text-2)",
  touchAction: "none",
};

const paletteCloseStyle: CSSProperties = {
  width: 14,
  height: 14,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "none",
  borderRadius: 3,
  background: "transparent",
  color: "var(--chrome-label)",
  cursor: "pointer",
  padding: 0,
  fontSize: "var(--dock-text)",
  lineHeight: 1,
};
