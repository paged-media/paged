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

// The items of a rail slot's flyout (chrome/rail/ToolSlot.tsx, which draws
// the flyout itself): the tear-off, and the slot's family card (editor ADR
// 1255) — the family across its slots by sub-section, the slot's tools of
// other families, the family's note and Edit tools… — or, without a card,
// the slot's members. Loaded the first time the pointer or the focus comes
// to a slot with a flyout: the rail draws without it.

import { useEffect, useEffectEvent, type CSSProperties } from "react";
import { useStrings } from "@paged-media/strings";
import { applicabilityOf } from "../applicability";
import type { ToolContribution } from "../../registries/tool";
import { TOOL_RAIL } from "../messages";
import type { RailFamilies } from "./arrangement";
import { familyCardOf } from "./family-card";
import {
  formatShortcut,
  isInert,
  toolStatusOf,
  tooltipFor,
  type SlotModel,
} from "./model";
import { plannedStyle, slotActiveStyle } from "./styles";
import { SlotGlyph } from "./ToolSlot";

export interface SlotFlyoutItemsProps {
  slot: SlotModel;
  face: ToolContribution;
  /** The rail's families: the items are the face's family card. Absent:
   *  the slot's own members. */
  families?: RailFamilies;
  effectiveTool: string;
  /** Active edit context's declared tool set — tools outside it dim. */
  restricted?: Set<string> | null;
  /** A member picked; `byPointer` false for Enter or Space. */
  onPick: (tool: ToolContribution, byPointer: boolean) => void;
  onTearOff?: () => void;
  /** The card's Edit tools…: the rail's Customize. */
  onEditTools?: () => void;
  /** The items are in the flyout (each time it opens). */
  onShown: () => void;
}

export default function SlotFlyoutItems({
  slot,
  face,
  families,
  effectiveTool,
  restricted,
  onPick,
  onTearOff,
  onEditTools,
  onShown,
}: SlotFlyoutItemsProps) {
  const strings = useStrings();
  const shown = useEffectEvent(onShown);
  useEffect(() => {
    shown();
  }, []);
  const card = families
    ? familyCardOf(
        slot,
        face,
        families.tools,
        families.familyOf,
        families.usable,
      )
    : undefined;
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

  return (
    <>
      {onTearOff && (
        <button
          type="button"
          role="menuitem"
          title={strings.t(TOOL_RAIL.tearOffTitle)}
          data-tool-tearoff={slot.group}
          onClick={onTearOff}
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
        const memberDimmed = restricted ? !restricted.has(member.id) : false;
        const memberInert = isInert(member);
        return (
          <button
            key={member.id}
            type="button"
            role="menuitem"
            title={tooltipFor(member)}
            data-tool={member.id}
            data-tool-status={toolStatusOf(member)}
            aria-disabled={memberInert ? true : undefined}
            data-context-dimmed={memberDimmed ? "true" : undefined}
            data-applies={applicabilityOf({
              exists: true,
              appliesHere: !memberDimmed,
              id: member.id,
            })}
            onClick={(e) => {
              if (memberInert) return;
              onPick(member, e.detail > 0);
            }}
            style={{
              ...(memberActive
                ? { ...flyoutItemStyle, ...slotActiveStyle }
                : flyoutItemStyle),
              ...(memberDimmed ? { opacity: 0.35 } : null),
              ...(memberInert ? plannedStyle : null),
            }}
          >
            <SlotGlyph tool={member} />
            <span style={flyoutLabelStyle}>{member.title}</span>
            {memberInert ? (
              <span style={flyoutShortcutStyle}>
                {member.unavailable ?? strings.t(TOOL_RAIL.comingSoon)}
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
          onClick={onEditTools}
          style={cardEditStyle}
        >
          {strings.t(TOOL_RAIL.editTools)}
        </button>
      )}
    </>
  );
}

const flyoutItemStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  height: 26,
  padding: "0 8px",
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--chrome-menu-text)",
  cursor: "pointer",
  textAlign: "left",
};

const flyoutLabelStyle: CSSProperties = {
  flex: 1,
  fontSize: "var(--dock-text)",
};

const flyoutShortcutStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};

const tearOffStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  height: 22,
  padding: "0 8px",
  marginBottom: 2,
  border: "none",
  borderBottom: "1px solid var(--chrome-border)",
  borderRadius: 0,
  background: "transparent",
  color: "var(--chrome-label)",
  cursor: "pointer",
  fontSize: "var(--dock-text-2)",
  textAlign: "left",
};

// The family card: its name and count, its sub-section headings, its note
// and Edit tools….
const cardHeadStyle: CSSProperties = {
  padding: "4px 8px 6px",
  fontSize: "var(--dock-text-2)",
  fontWeight: 600,
  color: "var(--chrome-label)",
};

const cardSectionStyle: CSSProperties = {
  padding: "6px 8px 2px",
  fontSize: "var(--dock-text-2)",
  color: "var(--chrome-label)",
  borderTop: "1px solid var(--chrome-border)",
  marginTop: 2,
};

const cardHintStyle: CSSProperties = {
  maxWidth: 220,
  padding: "6px 8px 2px",
  fontSize: "var(--dock-text-2)",
  lineHeight: 1.4,
  color: "var(--chrome-label)",
  borderTop: "1px solid var(--chrome-border)",
  marginTop: 2,
};

const cardEditStyle: CSSProperties = {
  ...flyoutItemStyle,
  marginTop: 2,
  color: "var(--pg-link)",
  fontSize: "var(--dock-text)",
};
