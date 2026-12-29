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
// the double-click tool-options popover. The flyout's items
// (SlotFlyout.tsx), the options' fields and the face tool's gesture handler
// load on demand, fetched when the pointer or the focus first comes to a
// slot.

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
import { Deferred } from "../ContainedError";
import { lazyPart } from "../lazy-part";
import { Icon, hasIcon } from "../../icons";
import { PluginGlyph } from "../../icons/plugin-glyph";
import {
  loadToolOptionFields,
  ToolOptionsPopover,
} from "../ToolOptionsPopover";
import { useRovingFocus } from "../../focus/roving-focus";
import { focusCanvasViewport } from "../../focus/canvas-surface";
import type { ToolContribution, ToolGroupId } from "../../registries/tool";
import { preloadToolGesture } from "../../tools/lazy-gesture";
import { TOOL_RAIL } from "../messages";
import { useEditorRoot, usePortalContainer } from "../../state/editor-root";
import { useEscapeHandler } from "../../interaction/escape-arbiter";
import { familyToolsOf, type RailFamilies } from "./arrangement";
import { isPlanned, tooltipFor, type SlotModel } from "./model";
import { flyoutPlacement, popoverAnchor, type RailAnchor } from "./RailTooltip";
import {
  slotStyle,
  plannedStyle,
  slotActiveStyle,
  flyoutMarkerStyle,
  flyoutStyle,
} from "./styles";

const LONG_PRESS_MS = 240;

// One fetch for every slot: the first hover, press or focus starts it, so
// a long-press (LONG_PRESS_MS) or Shift+F10 finds the items loaded.
// The module loader keeps the chunk: a second import() is the same one.
const loadFlyoutItems = () => import("./SlotFlyout");
const SlotFlyoutItems = lazyPart(loadFlyoutItems);

export function ToolSlot({
  slot,
  face,
  families,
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
  /** The rail's families: the flyout is the face's family card (editor
   *  ADR 1255), the family across its slots, by sub-section, with its
   *  note. Absent: the slot's own members. */
  families?: RailFamilies;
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
    place: ReturnType<typeof flyoutPlacement>;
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
  // What the flyout lists: the family card's tools, or the slot's
  // members. It is a flyout when it lists more than one.
  const listed = families
    ? familyToolsOf(
        slot,
        face,
        families.tools,
        families.familyOf,
        families.usable,
      )
    : null;
  const hasFlyout =
    (listed
      ? listed.members.length + listed.others.length
      : slot.members.length) > 1;
  const isActive = activeGroup === slot.group;

  // The pointer or the focus on the slot fetches what opening it shows,
  // and the face tool's handler, which loads on demand (lazy-gesture.ts):
  // a click arms it with its code already there.
  const prefetch = () => {
    if (hasFlyout) void loadFlyoutItems();
    if (face.options) void loadToolOptionFields();
    void preloadToolGesture(face);
  };

  const clearTimer = () => {
    if (longPressRef.current != null) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  // Escape closes the open flyout wherever the focus is: a pointer opens it
  // without taking focus (ADR 234), so the flyout's own key handler would
  // never hear the press, and the arbiter's built-in layer only defers.
  // Focus goes back to the tool when the flyout had it.
  useEscapeHandler({
    id: `paged.toolRail.flyout.${slot.group}`,
    tier: "menu",
    enabled: flyoutOpen,
    isActive: () => true,
    resolve: () => {
      const hadFocus =
        flyoutByKeyboard.current ||
        (flyoutRef.current?.contains(document.activeElement) ?? false);
      setFlyoutOpen(false);
      if (hadFocus) buttonRef.current?.focus();
    },
  });

  const openFlyout = () => {
    const rect = popoverAnchor(containerRef.current);
    const box = containerRef.current?.getBoundingClientRect();
    if (rect && box)
      setFlyoutPos({
        left: rect.left,
        top: rect.top,
        place: flyoutPlacement(box, window.innerHeight),
      });
    onUnhint?.();
    setFlyoutOpen(true);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    onUnhint?.();
    prefetch();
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

  // The items are in the flyout: one opened from the keyboard takes focus.
  const flyoutShown = () => {
    if (!flyoutByKeyboard.current) return;
    flyoutByKeyboard.current = false;
    flyoutRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled])')
      ?.focus();
  };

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
          prefetch();
          if (e.pointerType === "touch" || flyoutOpen) return;
          const at = popoverAnchor(containerRef.current);
          if (at) onHint?.(face, at);
        }}
        onPointerLeave={() => {
          clearTimer();
          onUnhint?.();
        }}
        onFocus={(e) => {
          prefetch();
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
            style={{
              ...flyoutStyle,
              ...flyoutPos.place,
              left: flyoutPos.left,
              overflowY: "auto",
            }}
            role="menu"
            aria-label={
              listed
                ? strings.t(TOOL_RAIL.familyCard, {
                    family: listed.family,
                    count: listed.members.length,
                  })
                : strings.t(TOOL_RAIL.groupTools, {
                    tool: slot.defaultTool.title,
                  })
            }
            data-tool-flyout={slot.group}
            data-tool-family={listed?.family}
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
            {/* Until the items arrive, the flyout stands empty at its
                place: nothing around it moves. */}
            <Deferred onFailed={() => setFlyoutOpen(false)}>
              <SlotFlyoutItems
                slot={slot}
                face={face}
                families={families}
                effectiveTool={effectiveTool}
                restricted={restricted}
                onPick={(member, byPointer) => {
                  setFlyoutOpen(false);
                  onPick(member);
                  if (byPointer) focusCanvasViewport({ engaged: true, root });
                  else buttonRef.current?.focus();
                }}
                onTearOff={
                  onTearOff
                    ? () => {
                        setFlyoutOpen(false);
                        onTearOff(slot.group, {
                          x: flyoutPos.left,
                          y: flyoutPos.top,
                        });
                      }
                    : undefined
                }
                onEditTools={
                  onEditTools
                    ? () => {
                        setFlyoutOpen(false);
                        onEditTools();
                      }
                    : undefined
                }
                onShown={flyoutShown}
              />
            </Deferred>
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

/** The module's own glyph (`iconSvg`, sanitized), else the host's icon,
 *  else the shortcut letter as a fallback. */
export function SlotGlyph({ tool }: { tool: ToolContribution }) {
  if (tool.iconSvg) return <PluginGlyph svg={tool.iconSvg} size={18} />;
  if (hasIcon(tool.icon)) return <Icon name={tool.icon} size={18} />;
  const letter = tool.shortcut
    ? tool.shortcut
        .replace(/^shift\+/, "")
        .slice(0, 1)
        .toUpperCase()
    : tool.title.slice(0, 1).toUpperCase();
  return (
    <span style={{ fontSize: "var(--dock-text)", fontWeight: 600 }}>
      {letter}
    </span>
  );
}
