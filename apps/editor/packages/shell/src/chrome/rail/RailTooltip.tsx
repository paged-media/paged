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

// The tool rail's tooltip (chrome/rail/ToolRail.tsx): one for the whole
// rail, anchored past its right edge, with the tool's cluster, key,
// description and the working tools behind its flyout.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStrings } from "@paged-media/strings";
import type { ToolContribution } from "../../registries/tool";
import { usePortalContainer } from "../../state/editor-root";
import { TOOL_RAIL } from "../messages";
import { formatShortcut, isInert } from "./model";
import {
  tooltipStyle,
  tooltipClusterStyle,
  tooltipHeadStyle,
  tooltipTitleStyle,
  tooltipKeyStyle,
  tooltipBodyStyle,
  tooltipMoreStyle,
  SLOT,
} from "./styles";

/** A popover's top-left: just past the rail's right edge (NOT the
 *  slot's — in two columns the slot's right edge of the left column is
 *  the right column), level with the slot. */
export interface RailAnchor {
  left: number;
  top: number;
}

export function popoverAnchor(el: HTMLElement | null): RailAnchor | null {
  if (!el) return null;
  const slot = el.getBoundingClientRect();
  const rail = el.closest("[data-tool-rail]")?.getBoundingClientRect();
  return { left: (rail?.right ?? slot.right) + 6, top: slot.top };
}

/** Where a slot's flyout stands in a window `height` tall (Direct Layout
 *  10.12, a family card at 800 × 600): down from the slot's top, or up
 *  from its bottom when there is more room above, never past the edge;
 *  a family taller than the room scrolls inside. */
export function flyoutPlacement(
  slot: { top: number; bottom: number },
  height: number,
): { top?: number; bottom?: number; maxHeight: number } {
  const below = height - slot.top - 8;
  const above = slot.bottom - 8;
  return below >= above
    ? { top: slot.top, maxHeight: Math.max(0, below) }
    : { bottom: height - slot.bottom, maxHeight: Math.max(0, above) };
}

const TOOLTIP_DELAY_MS = 350;
/** After a tooltip closes, the next one within this window opens at
 *  once — scanning down the rail reads tool after tool, not a wait each. */
const TOOLTIP_WARM_MS = 500;

export interface RailHint {
  tool: ToolContribution;
  /** Label of the cluster the slot sits in. */
  cluster?: string;
  /** Working tools behind the slot's flyout, besides this one. */
  more: number;
  anchor: RailAnchor;
}

/** One tooltip for the whole rail: delayed on first hover, immediate
 *  while the pointer moves from slot to slot. */
export function useRailTooltip() {
  const portalContainer = usePortalContainer();
  const [hint, setHint] = useState<RailHint | null>(null);
  const timer = useRef<number | null>(null);
  const visible = useRef(false);
  const warmUntil = useRef(0);

  const clear = () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };

  // eslint-disable-next-line no-restricted-syntax -- a hook's result: callers may compare it (ADR 229)
  const show = useCallback((h: RailHint) => {
    clear();
    if (visible.current || performance.now() < warmUntil.current) {
      visible.current = true;
      setHint(h);
      return;
    }
    timer.current = window.setTimeout(() => {
      visible.current = true;
      setHint(h);
    }, TOOLTIP_DELAY_MS);
  }, []);

  // eslint-disable-next-line no-restricted-syntax -- a hook's result: callers may compare it (ADR 229)
  const hide = useCallback(() => {
    clear();
    if (visible.current)
      warmUntil.current = performance.now() + TOOLTIP_WARM_MS;
    visible.current = false;
    setHint(null);
  }, []);

  useEffect(() => clear, []);

  const node = hint
    ? createPortal(
        <RailTooltip hint={hint} />,
        portalContainer ?? document.body,
      )
    : null;
  return { show, hide, node };
}

function RailTooltip({ hint }: { hint: RailHint }) {
  const strings = useStrings();
  const { tool, cluster, more, anchor } = hint;
  const inert = isInert(tool);
  return (
    <div
      role="tooltip"
      data-tool-tooltip={tool.id}
      style={{
        ...tooltipStyle,
        left: anchor.left,
        top: `calc(${anchor.top}px + ${SLOT} / 2)`,
      }}
    >
      {cluster && <div style={tooltipClusterStyle}>{cluster}</div>}
      <div style={tooltipHeadStyle}>
        <span style={tooltipTitleStyle}>{tool.title}</span>
        {!inert && tool.shortcut && (
          <kbd style={tooltipKeyStyle}>{formatShortcut(tool.shortcut)}</kbd>
        )}
      </div>
      {inert ? (
        <div style={tooltipBodyStyle}>
          {tool.unavailable ?? strings.t(TOOL_RAIL.comingSoon)}
        </div>
      ) : (
        tool.description && (
          <div style={tooltipBodyStyle}>{tool.description}</div>
        )
      )}
      {more > 0 && (
        <div style={tooltipMoreStyle}>
          {strings.t(TOOL_RAIL.more, { count: more })}
        </div>
      )}
    </div>
  );
}
