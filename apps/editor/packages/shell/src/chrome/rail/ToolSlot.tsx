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

// One slot of the tool rail (chrome/rail/ToolRail.tsx): its group's face
// tool, the long-press / context-menu flyout of the group's members, and
// the double-click tool-options popover.

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { useStrings } from "@paged-media/strings";
import { applicabilityOf, applicabilityStyle } from "../applicability";
import { Icon, hasIcon } from "../../icons";
import { ToolOptionsPopover } from "../ToolOptionsPopover";
import { useRovingFocus } from "../../focus/roving-focus";
import { focusCanvasViewport } from "../../focus/canvas-surface";
import type { ToolContribution, ToolGroupId } from "../../registries/tool";
import { TOOL_RAIL } from "../messages";
import { useEditorRoot, usePortalContainer } from "../../state/editor-root";
import type { FamilyCard } from "./arrangement";
import { formatShortcut, isPlanned, tooltipFor, type SlotModel } from "./model";
import { popoverAnchor, type RailAnchor } from "./RailTooltip";
import {
  slotStyle,
  plannedStyle,
  slotActiveStyle,
  flyoutMarkerStyle,
  flyoutStyle,
  flyoutItemStyle,
  flyoutLabelStyle,
  flyoutShortcutStyle,
  tearOffStyle,
  cardHeadStyle,
  cardSectionStyle,
  cardHintStyle,
  cardEditStyle,
} from "./styles";

const LONG_PRESS_MS = 240;

export function ToolSlot({
  slot,
  face,
  card,
  temporary = false,
  activeGroup,
  effectiveTool,
  restricted,
  onPick,
  onTearOff,
  onEditTools,
  onHint,
  onUnhint,
}: {
  slot: SlotModel;
  face: ToolContribution;
  /** The slot's family card (editor ADR 1255): the flyout lists the
   *  family across its slots, by sub-section, with its note. Absent: the
   *  slot's own members. */
  card?: FamilyCard;
  /** Drawn only for now (a specialist picked from All tools). */
  temporary?: boolean;
  activeGroup: ToolGroupId | undefined;
  effectiveTool: string;
  /** Active edit context's declared tool set — tools outside it dim. */
  restricted?: Set<string> | null;
  onPick: (tool: ToolContribution) => void;
  onTearOff?: (group: ToolGroupId, pos: { x: number; y: number }) => void;
  /** The card's Edit tools…: the rail's Customize. */
  onEditTools?: () => void;
  /** Hover/focus — ask the rail to show this tool's tooltip. */
  onHint?: (tool: ToolContribution, anchor: RailAnchor) => void;
  onUnhint?: () => void;
}) {
  const portalContainer = usePortalContainer();
  const root = useEditorRoot();
  const strings = useStrings();
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  // Flyout is portalled to <body> so it escapes the rail's overflow
  // clip (overflow-y:auto forces overflow-x to compute as auto too).
  // Position is captured from the slot rect at open time.
  const [flyoutPos, setFlyoutPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  // Double-click tool-options popover (T8), same portal treatment.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsPos, setOptionsPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const longPressRef = useRef<number | null>(null);
  const openedByHold = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // The flyout is a menu: opened from the keyboard (Shift+F10 or the
  // context-menu key on a focused tool) it takes focus, walks with the
  // arrows and typeahead, and Escape hands focus back to the tool.
  const flyoutByKeyboard = useRef(false);
  const flyoutRoving = useRovingFocus({
    orientation: "vertical",
    items: '[role="menuitem"]',
    typeahead: true,
  });
  // The flyout's rows: the card's sections and the other families' tools,
  // or the slot's members.
  const rows: Array<
    | { kind: "head"; text: string; id: string }
    | { kind: "tool"; tool: ToolContribution }
  > = card
    ? [
        ...card.sections.flatMap((section) => [
          ...(section.title
            ? [
                {
                  kind: "head" as const,
                  text: section.title,
                  id: `s:${section.title}`,
                },
              ]
            : []),
          ...section.tools.map((tool) => ({ kind: "tool" as const, tool })),
        ]),
        ...card.others.flatMap((other) => [
          {
            kind: "head" as const,
            text: other.family,
            id: `f:${other.family}`,
          },
          ...other.tools.map((tool) => ({ kind: "tool" as const, tool })),
        ]),
      ]
    : slot.members.map((tool) => ({ kind: "tool" as const, tool }));
  const flyoutTools = rows.flatMap((r) => (r.kind === "tool" ? [r.tool] : []));
  const hasFlyout = flyoutTools.length > 1;
  const isActive = activeGroup === slot.group;

  const clearTimer = () => {
    if (longPressRef.current != null) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  const openFlyout = () => {
    const rect = popoverAnchor(containerRef.current);
    if (rect) setFlyoutPos({ left: rect.left, top: rect.top });
    onUnhint?.();
    setFlyoutOpen(true);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    onUnhint?.();
    if (e.button !== 0 || !hasFlyout) return;
    openedByHold.current = false;
    longPressRef.current = window.setTimeout(() => {
      openedByHold.current = true;
      openFlyout();
    }, LONG_PRESS_MS);
  };

  const onClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    clearTimer();
    // A hold opened the flyout — don't also activate the face tool.
    if (openedByHold.current) {
      openedByHold.current = false;
      return;
    }
    // A pointer click hands focus back to the document (ADR 234): the
    // next arrow nudges, as it did before the rail was a toolbar. Enter
    // or Space on a focused tool (`detail` 0) keeps focus on the rail.
    if (e.detail > 0) focusCanvasViewport({ engaged: true, root });
    // Alt+click cycles the slot through its group's hidden tools —
    // the non-conflicting form of "cycle within a group" (the
    // Shift+key combos are real tool shortcuts of their own).
    // Planned members are skipped: cycling onto one would park the
    // slot on an inert face.
    if (e.altKey && slot.members.length > 1) {
      const start = slot.members.findIndex((m) => m.id === face.id);
      for (let step = 1; step <= slot.members.length; step++) {
        const next = slot.members[(start + step) % slot.members.length];
        if (isPlanned(next)) continue;
        onPick(next);
        return;
      }
      return;
    }
    onPick(face);
  };

  useEffect(() => {
    if (!flyoutOpen || !flyoutByKeyboard.current) return;
    flyoutByKeyboard.current = false;
    flyoutRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled])')
      ?.focus();
  }, [flyoutOpen]);

  // Close the flyout on a pointer-down OUTSIDE this slot. The
  // containment check keeps the opening gesture's own trailing pointer
  // event (and clicks on the flyout items) from closing it prematurely.
  useEffect(() => {
    if (!flyoutOpen) return;
    const close = (e: PointerEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (flyoutRef.current?.contains(target)) return;
      setFlyoutOpen(false);
    };
    window.addEventListener("pointerdown", close, { capture: true });
    return () =>
      window.removeEventListener("pointerdown", close, { capture: true });
  }, [flyoutOpen]);

  // Palette semantics: an inapplicable slot is not rendered at all. See
  // the `data-applies` note below for why hiding rather than dimming.
  const applies = applicabilityOf({
    exists: true,
    appliesHere: !restricted || restricted.has(face.id),
    id: face.id,
  });
  if (!applicabilityStyle(applies, "palette").visible) return null;

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button
        ref={buttonRef}
        type="button"
        // The rail tooltip (useRailTooltip) replaces the native `title`:
        // that one waits ~1 s and can say no more than the name.
        aria-label={tooltipFor(face)}
        aria-pressed={isActive}
        aria-disabled={isPlanned(face) ? true : undefined}
        data-tool-slot={slot.group}
        data-tool={face.id}
        data-tool-temporary={temporary ? "" : undefined}
        data-tool-status={isPlanned(face) ? "planned" : undefined}
        data-active={isActive ? "true" : "false"}
        data-context-dimmed={
          restricted && !restricted.has(face.id) ? "true" : undefined
        }
        // Phase F — the rail is a PALETTE: a surface the eye scans, so
        // an inapplicable tool costs attention rather than teaching
        // anything. It holds 60 tools (28 built-in + 19 draw + 13
        // image), and inside `sheet` — whose context declares
        // `toolIds: []` — every one of them would dim. Inside draw's own
        // `vectorGraphic`, which declares 3 of draw's 19, 57 would.
        //
        // Dimming is an escape hatch when a few things do not apply and a
        // wall of grey when almost nothing does; at that ratio it makes
        // the context read as a degraded version of the app instead of a
        // place with its own tools. So on a palette `elsewhere` HIDES.
        // Selection stays regardless (ALWAYS_IN_PALETTE) so the way out
        // is never more than one obvious click.
        data-applies={applicabilityOf({
          exists: true,
          appliesHere: !restricted || restricted.has(face.id),
          id: face.id,
        })}
        onPointerDown={onPointerDown}
        onPointerUp={clearTimer}
        onPointerEnter={(e) => {
          if (e.pointerType === "touch" || flyoutOpen) return;
          const at = popoverAnchor(containerRef.current);
          if (at) onHint?.(face, at);
        }}
        onPointerLeave={() => {
          clearTimer();
          onUnhint?.();
        }}
        onFocus={(e) => {
          const at = popoverAnchor(containerRef.current);
          if (at && e.currentTarget.matches(":focus-visible"))
            onHint?.(face, at);
        }}
        onBlur={() => onUnhint?.()}
        onClick={onClick}
        onDoubleClick={() => {
          // T8 — double-click opens the tool's options; no-op if none.
          if (!face.options) return;
          const rect = popoverAnchor(containerRef.current);
          if (rect) setOptionsPos({ left: rect.left, top: rect.top });
          setFlyoutOpen(false);
          setOptionsOpen(true);
        }}
        onKeyDown={(e) => {
          // Shift+F10 and the context-menu key open the group's flyout
          // (not every platform turns them into a contextmenu event).
          if (!hasFlyout) return;
          if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10"))
            return;
          e.preventDefault();
          flyoutByKeyboard.current = true;
          openFlyout();
        }}
        onContextMenu={(e) => {
          if (!hasFlyout) return;
          e.preventDefault();
          flyoutByKeyboard.current = e.currentTarget.matches(":focus-visible");
          openFlyout();
        }}
        style={{
          ...(isActive ? { ...slotStyle, ...slotActiveStyle } : slotStyle),
          // Context restriction — dimmed but CLICKABLE (a pick commits the
          // context and activates; see the rail's pick handler).
          ...(restricted && !restricted.has(face.id)
            ? { opacity: 0.35 }
            : null),
          ...(isPlanned(face) ? plannedStyle : null),
        }}
      >
        <SlotGlyph tool={face} />
        {hasFlyout && <span style={flyoutMarkerStyle} aria-hidden />}
      </button>

      {flyoutOpen &&
        hasFlyout &&
        flyoutPos &&
        createPortal(
          <div
            ref={(el) => {
              flyoutRef.current = el;
              const detach = flyoutRoving.ref(el);
              return () => {
                flyoutRef.current = null;
                detach?.();
              };
            }}
            style={{ ...flyoutStyle, left: flyoutPos.left, top: flyoutPos.top }}
            role="menu"
            aria-label={
              card
                ? strings.t(TOOL_RAIL.familyCard, {
                    family: card.family,
                    count: card.count,
                  })
                : strings.t(TOOL_RAIL.groupTools, {
                    tool: slot.defaultTool.title,
                  })
            }
            data-tool-flyout={slot.group}
            data-tool-family={card?.family}
            onFocus={flyoutRoving.onFocus}
            onKeyDown={(e) => {
              if (e.key === "Escape" || e.key === "Tab") {
                e.preventDefault();
                setFlyoutOpen(false);
                buttonRef.current?.focus();
                return;
              }
              flyoutRoving.onKeyDown(e);
            }}
          >
            {onTearOff && (
              <button
                type="button"
                role="menuitem"
                title={strings.t(TOOL_RAIL.tearOffTitle)}
                data-tool-tearoff={slot.group}
                onClick={() => {
                  setFlyoutOpen(false);
                  onTearOff(slot.group, {
                    x: flyoutPos.left,
                    y: flyoutPos.top,
                  });
                }}
                style={tearOffStyle}
              >
                ⠿ {strings.t(TOOL_RAIL.tearOff)}
              </button>
            )}
            {card && (
              <div style={cardHeadStyle} data-family-card-head="">
                {strings.t(TOOL_RAIL.familyCard, {
                  family: card.family,
                  count: card.count,
                })}
              </div>
            )}
            {rows.map((row) => {
              if (row.kind === "head")
                return (
                  <div
                    key={row.id}
                    role="presentation"
                    data-family-section={row.text}
                    style={cardSectionStyle}
                  >
                    {row.text}
                  </div>
                );
              const member = row.tool;
              const memberActive = member.id === effectiveTool;
              const memberDimmed = restricted
                ? !restricted.has(member.id)
                : false;
              const memberPlanned = isPlanned(member);
              return (
                <button
                  key={member.id}
                  type="button"
                  role="menuitem"
                  title={tooltipFor(member)}
                  data-tool={member.id}
                  data-tool-status={memberPlanned ? "planned" : undefined}
                  aria-disabled={memberPlanned ? true : undefined}
                  data-context-dimmed={memberDimmed ? "true" : undefined}
                  data-applies={applicabilityOf({
                    exists: true,
                    appliesHere: !memberDimmed,
                    id: member.id,
                  })}
                  onClick={(e) => {
                    if (memberPlanned) return;
                    setFlyoutOpen(false);
                    onPick(member);
                    if (e.detail > 0)
                      focusCanvasViewport({ engaged: true, root });
                    else buttonRef.current?.focus();
                  }}
                  style={{
                    ...(memberActive
                      ? { ...flyoutItemStyle, ...slotActiveStyle }
                      : flyoutItemStyle),
                    ...(memberDimmed ? { opacity: 0.35 } : null),
                    ...(memberPlanned ? plannedStyle : null),
                  }}
                >
                  <SlotGlyph tool={member} />
                  <span style={flyoutLabelStyle}>{member.title}</span>
                  {memberPlanned ? (
                    <span style={flyoutShortcutStyle}>
                      {strings.t(TOOL_RAIL.comingSoon)}
                    </span>
                  ) : (
                    member.shortcut && (
                      <span style={flyoutShortcutStyle}>
                        {formatShortcut(member.shortcut)}
                      </span>
                    )
                  )}
                </button>
              );
            })}
            {card?.hint && (
              <div role="note" data-family-hint="" style={cardHintStyle}>
                {card.hint}
              </div>
            )}
            {card && onEditTools && (
              <button
                type="button"
                role="menuitem"
                data-family-edit-tools=""
                onClick={() => {
                  setFlyoutOpen(false);
                  onEditTools();
                }}
                style={cardEditStyle}
              >
                {strings.t(TOOL_RAIL.editTools)}
              </button>
            )}
          </div>,
          portalContainer ?? document.body,
        )}

      {optionsOpen &&
        face.options &&
        optionsPos &&
        createPortal(
          <>
            <div
              style={{ position: "fixed", inset: 0, zIndex: 50 }}
              onClick={() => setOptionsOpen(false)}
              aria-hidden
            />
            <ToolOptionsPopover
              spec={face.options}
              style={{
                position: "fixed",
                left: optionsPos.left,
                top: optionsPos.top,
                zIndex: 51,
              }}
            />
          </>,
          portalContainer ?? document.body,
        )}
    </div>
  );
}

/** Icon if the glyph exists, else the shortcut letter as a fallback. */
export function SlotGlyph({ tool }: { tool: ToolContribution }) {
  if (hasIcon(tool.icon)) return <Icon name={tool.icon} size={18} />;
  const letter = tool.shortcut
    ? tool.shortcut
        .replace(/^shift\+/, "")
        .slice(0, 1)
        .toUpperCase()
    : tool.title.slice(0, 1).toUpperCase();
  return <span style={{ fontSize: 12, fontWeight: 600 }}>{letter}</span>;
}
