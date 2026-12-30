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

// Modifier hints (the interaction specification's §7.5 and §11.4; editor
// ADR 1201's consequences: the habits it changed ship with hints on the
// canvas; plan task IC10). A strip over the canvas's bottom-left names what
// the modifiers do with the tool in hand — the handler's own
// `modifierHints` (the contract, extensions ADR 1109), else the host's for
// its built-in tools — and lights the
// ones held. It shows for a tool's first uses and then recedes; a
// preference keeps it showing. It hints only for a tool the editor's rail
// offers: a tool the profile does not show (Selection in a viewer, a
// spring-loaded tool the rail leaves out) is not one the user is learning
// (editor ADR 274, amendment of 2026-11-18). Nor does it hint to who may
// only fill a template's fields or look at it, whose tools move and
// duplicate nothing, or on a phone, which has no such keys.

import { useEffect } from "react";
import { useStrings } from "@paged-media/strings";

import type { ModifierHint } from "@paged-media/plugin-api";

import { MODIFIER_HINTS } from "../chrome/messages";
import { useHeldPress, type HeldPress } from "../state/held-press";
import { useChromeRegions } from "../state/chrome-regions";
import { useCompactLayout } from "../state/compact";
import { useSessionRole } from "../state/session-role";
import {
  useModifierState,
  type ModifierState,
} from "../hooks/useModifierState";
import { useEditorScope, type EditorScope } from "../state/editor-scope";
import { isRecord, oneOf, parseStored } from "../lib/stored-settings";
import {
  liveSetting,
  storedSetting,
  type SettingCodec,
} from "../state/stored-setting";

/** The storage keys (scripts/settings-inventory.json). */
export const MODIFIER_HINTS_ALWAYS_KEY = "paged.modifierHints.always";
export const MODIFIER_HINTS_USES_KEY = "paged.modifierHints.uses";

/** The command that flips "keep modifier hints visible". */
export const MODIFIER_HINTS_COMMAND = "paged.preferences.modifierHints";

/** How many times a tool is taken up before its hints recede. */
export const MODIFIER_HINT_USES = 5;

/** When the hints show: always, for a tool's first five uses (the
 *  default), or never (Direct Layout 12.11). */
export type ModifierHintsMode = "always" | "firstFive" | "never";

/** Stored as "true" (always) or "never"; the default removes the key, so
 *  a choice saved before Never existed reads as it did. */
const MODE_CODEC: SettingCodec<ModifierHintsMode> = {
  decode: (raw) =>
    raw === "true" ? "always" : raw === "never" ? "never" : undefined,
  encode: (mode) =>
    mode === "always" ? "true" : mode === "never" ? "never" : null,
};

export const MODIFIER_HINTS_ALWAYS_SETTING = liveSetting(
  storedSetting<ModifierHintsMode>(
    MODIFIER_HINTS_ALWAYS_KEY,
    "firstFive",
    oneOf("always", "firstFive", "never"),
    { codec: MODE_CODEC },
  ),
);

/** The uses per tool, read field by field (ADR 247): a record of counts,
 *  where a count that is not a finite, non-negative number is dropped. */
const USES_CODEC: SettingCodec<Record<string, number>> = {
  decode(raw) {
    const parsed = parseStored(raw);
    if (!isRecord(parsed)) return undefined;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed))
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
    return out;
  },
  encode: (value) => JSON.stringify(value),
};

export const MODIFIER_HINT_USES_SETTING = liveSetting(
  storedSetting<Record<string, number>>(MODIFIER_HINTS_USES_KEY, {}, isRecord, {
    codec: USES_CODEC,
  }),
);

/** Are the hints kept visible past a tool's first uses? */
export function modifierHintsAlways(scope: EditorScope): boolean {
  return MODIFIER_HINTS_ALWAYS_SETTING.get(scope) === "always";
}

/** Keep the hints visible (or let them recede again), remembered; a host
 *  that refuses storage keeps the choice for this session. */
export function setModifierHintsAlways(scope: EditorScope, on: boolean): void {
  MODIFIER_HINTS_ALWAYS_SETTING.set(scope, on ? "always" : "firstFive");
}

/** Count one more use of `toolId` (it was taken up). */
function noteUse(scope: EditorScope, toolId: string): void {
  const uses = MODIFIER_HINT_USES_SETTING.get(scope);
  MODIFIER_HINT_USES_SETTING.set(scope, {
    ...uses,
    [toolId]: (uses[toolId] ?? 0) + 1,
  });
}

type Messages = typeof MODIFIER_HINTS;

/** The host's hints for its built-in tools whose handler names none (the
 *  Selection tools have no handler). */
export function builtInHints(
  toolId: string,
  t: (m: Messages[keyof Messages]) => string,
): ModifierHint[] {
  switch (toolId) {
    case "paged.tool.select":
      return [
        { keys: ["shift"], label: t(MODIFIER_HINTS.toggle) },
        { keys: ["alt"], label: t(MODIFIER_HINTS.duplicate) },
        { keys: ["primary"], label: t(MODIFIER_HINTS.noSnap) },
        { keys: ["space"], label: t(MODIFIER_HINTS.pan) },
      ];
    case "paged.tool.directSelect":
      return [
        { keys: ["shift"], label: t(MODIFIER_HINTS.toggle) },
        { keys: ["primary"], label: t(MODIFIER_HINTS.noSnap) },
      ];
    case "paged.tool.rectangle":
    case "paged.tool.ellipse":
    case "paged.tool.polygon":
      return [
        { keys: ["shift"], label: t(MODIFIER_HINTS.square) },
        { keys: ["alt"], label: t(MODIFIER_HINTS.fromCentre) },
      ];
    default:
      return [];
  }
}

/** The keys of a drag that is under way (`HeldPress`). */
export function pressHints(
  press: HeldPress,
  t: (m: Messages[keyof Messages]) => string,
): ModifierHint[] {
  const noSnap: ModifierHint = {
    keys: ["primary"],
    label: t(MODIFIER_HINTS.noSnap),
  };
  switch (press) {
    case "move":
      return [
        { keys: ["shift"], label: t(MODIFIER_HINTS.axis) },
        { keys: ["alt"], label: t(MODIFIER_HINTS.duplicate) },
        noSnap,
      ];
    case "resize":
      return [
        { keys: ["shift"], label: t(MODIFIER_HINTS.proportions) },
        { keys: ["alt"], label: t(MODIFIER_HINTS.fromCentre) },
        noSnap,
      ];
    case "rotate":
      return [{ keys: ["shift"], label: t(MODIFIER_HINTS.steps) }];
  }
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function keyName(key: ModifierHint["keys"][number]): string {
  switch (key) {
    case "shift":
      return "⇧";
    case "alt":
      return IS_MAC ? "⌥" : "Alt";
    case "primary":
      return IS_MAC ? "⌘" : "Ctrl";
    case "ctrl":
      return IS_MAC ? "⌃" : "Ctrl";
    case "space":
      return "Space";
  }
}

function held(key: ModifierHint["keys"][number], m: ModifierState): boolean {
  switch (key) {
    case "shift":
      return m.shift;
    case "alt":
      return m.alt;
    case "primary":
      return IS_MAC ? m.meta : m.ctrl;
    case "ctrl":
      return m.ctrl;
    case "space":
      return false;
  }
}

export interface ModifierHintsProps {
  /** The tool in hand. */
  toolId: string;
  /** Its handler's own hints (the contract's `modifierHints`), if any. */
  hints?: readonly ModifierHint[] | null;
}

/** The strip; renders nothing when the tool names no hints, the rail does
 *  not offer it, or its hints have receded. */
export function ModifierHints({ toolId, hints }: ModifierHintsProps) {
  const strings = useStrings();
  const scope = useEditorScope();
  const rail = useChromeRegions().offersTool(toolId);
  const role = useSessionRole();
  const phone = useCompactLayout() !== null;
  const offered = rail && role !== "filler" && role !== "viewer" && !phone;
  const mode = MODIFIER_HINTS_ALWAYS_SETTING.use();
  const always = mode === "always";
  const uses = MODIFIER_HINT_USES_SETTING.use();
  const mods = useModifierState();
  // Taking a tool up counts one use of it; a tool the rail does not offer
  // is not taken up.
  useEffect(() => {
    if (toolId && offered) noteUse(scope, toolId);
  }, [scope, toolId, offered]);
  const press = useHeldPress();
  const list = press
    ? pressHints(press, (m) => strings.t(m))
    : hints && hints.length > 0
      ? hints
      : builtInHints(toolId, (m) => strings.t(m));
  const early = (uses[toolId] ?? 0) <= MODIFIER_HINT_USES;
  if (mode === "never") return null;
  if (!offered || list.length === 0 || (!always && !early)) return null;
  return (
    <div
      data-modifier-hints={toolId}
      role="note"
      aria-label={strings.t(MODIFIER_HINTS.label)}
      style={stripStyle}
    >
      {list.map((h) => {
        const on = h.keys.every((k) => held(k, mods));
        return (
          <span
            key={`${h.keys.join("+")}:${h.label}`}
            data-modifier-hint={h.keys.join("+")}
            data-held={on ? "" : undefined}
            style={on ? heldStyle : hintStyle}
          >
            <kbd style={kbdStyle}>{h.keys.map(keyName).join(" ")}</kbd>{" "}
            {h.label}
          </span>
        );
      })}
    </div>
  );
}

const stripStyle: React.CSSProperties = {
  position: "absolute",
  // Under the names of the pages: a page that fits the window leaves 40 px
  // below it, and its name hangs in the upper half of them.
  left: 12,
  bottom: 2,
  display: "flex",
  flexWrap: "wrap",
  gap: "0 8px",
  maxWidth: "calc(100% - 24px)",
  padding: "0 8px",
  lineHeight: "18px",
  borderRadius: 6,
  background: "var(--elevated)",
  color: "var(--fg-muted, var(--fg))",
  border: "1px solid var(--border)",
  fontSize: "var(--dock-text-3, 12px)",
  pointerEvents: "none",
  opacity: 0.92,
  zIndex: 2,
};

const hintStyle: React.CSSProperties = { whiteSpace: "nowrap" };

const heldStyle: React.CSSProperties = {
  whiteSpace: "nowrap",
  color: "var(--fg)",
  fontWeight: 600,
};

const kbdStyle: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "inherit",
  lineHeight: "14px",
  padding: "0 4px",
  borderRadius: 3,
  border: "1px solid var(--border)",
};
