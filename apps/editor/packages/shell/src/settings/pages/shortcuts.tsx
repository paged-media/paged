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

// Shortcut lookup (the brief's 12.10): the LIVE keybinding registry,
// module bindings included, searched by name, key or context, or by
// pressing the keys. A captured chord never runs: the recorder takes the
// key before the registry sees it, so capturing ⌘U names Smart guides
// and leaves them as they are. The first Escape stops the capture (the
// menu tier of the Escape arbiter, ahead of the dialog's), the second
// leaves Settings, and the focus goes back to what opened it. "Show in
// menu" hands the row to the menu bar's reveal (Direct Layout MN-2).

import { useRef, useState, type CSSProperties } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";

import { prettyKey } from "../../chrome/menu/accelerators";
import {
  useMenuReveal,
  useMenuRevealAvailable,
} from "../../chrome/menu/reveal";
import { useEscapeHandler } from "../../interaction/escape-arbiter";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistries } from "../../state/registries-context";
import { useRegistryView } from "../../state/live";
import { closeSettings } from "../session";
import { buttonStyle, PageNote } from "../rows";

export const SHORTCUTS = defineMessages("settings.shortcuts", {
  search: "Find a shortcut by name, key or context",
  record: "Press keys to look up",
  recording: "Press the keys… (Escape stops)",
  allContexts: "All contexts",
  context: "Context",
  general: "General",
  appliesNow: "Applies now",
  inContext: "In its context",
  none: "No shortcut matches.",
  showInMenu: "Show in menu",
  pressed: "Keys pressed · {keys}",
  notBound: "{keys} is not bound.",
  note: "A key pressed here is only looked up: it does not run its command.",
});

const MODIFIER_KEYS = new Set(["Meta", "Control", "Alt", "Shift", "OS"]);

/** The platform's primary modifier, as its key reads ("⌘", "Ctrl"). */
export function primaryKeyLabel(): string {
  return prettyKey("cmd+x").startsWith("⌘") ? "⌘" : "Ctrl";
}

const isMac = () => primaryKeyLabel() === "⌘";

/** A combo in one spelling: modifiers sorted, the key last, lower case. */
export function normalCombo(combo: string): string {
  const parts = combo.toLowerCase().split("+");
  const key = parts.pop() ?? "";
  const mods = new Set(
    parts.map((m) =>
      m === "meta" || m === "command"
        ? "cmd"
        : m === "control"
          ? "ctrl"
          : m === "option"
            ? "alt"
            : m === "mod"
              ? isMac()
                ? "cmd"
                : "ctrl"
              : m,
    ),
  );
  return [...[...mods].sort(), key].join("+");
}

/** The combo a key press names, or null for a modifier alone. */
export function comboOfEvent(e: {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  // A letter by its physical key: Option or Shift change the character.
  const letter = /^Key([A-Z])$/.exec(e.code ?? "")?.[1]?.toLowerCase();
  const digit = /^Digit([0-9])$/.exec(e.code ?? "")?.[1];
  const key = letter ?? digit ?? e.key.toLowerCase();
  const mods = [
    e.metaKey && "cmd",
    e.ctrlKey && "ctrl",
    e.altKey && "alt",
    e.shiftKey && "shift",
  ].filter(Boolean);
  return normalCombo([...mods, key === " " ? "space" : key].join("+"));
}

interface Row {
  command: string;
  title: string;
  category: string;
  keys: string[];
  combos: string[];
}

export function ShortcutLookup() {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  const registries = useRegistries();
  const keybindings = useRegistryView(registries.keybindings);
  const commands = useRegistryView(registries.commands);
  const reveal = useMenuReveal();
  const canReveal = useMenuRevealAvailable();
  const [query, setQuery] = useState("");
  const [context, setContext] = useState("");
  const [recording, setRecording] = useState(false);
  const [pressed, setPressed] = useState<{
    combo: string;
    now: string | null;
  } | null>(null);
  const recorder = useRef<HTMLButtonElement>(null);

  // The first Escape stops the capture; the dialog's own (modal tier)
  // handler takes the next one.
  useEscapeHandler({
    id: "paged.settings.shortcutRecorder",
    tier: "menu",
    enabled: recording,
    isActive: () => recording,
    resolve: () => setRecording(false),
  });

  const byCommand = new Map<string, Row>();
  for (const b of keybindings.list()) {
    const c = commands.get(b.command);
    const row = byCommand.get(b.command) ?? {
      command: b.command,
      title: c?.title ?? b.command,
      category: c?.category ?? t(SHORTCUTS.general),
      keys: [],
      combos: [],
    };
    const combo = normalCombo(b.key);
    if (!row.combos.includes(combo)) {
      row.combos.push(combo);
      // The platform's spelling only: cmd+ on a Mac, ctrl+ elsewhere.
      const mods = combo.split("+").slice(0, -1);
      const twin = (from: string, to: string) =>
        normalCombo(combo.replace(from, to));
      const has = (c: string) =>
        keybindings
          .list()
          .some((o) => o.command === b.command && normalCombo(o.key) === c);
      const foreign = isMac()
        ? mods.includes("ctrl") &&
          !mods.includes("cmd") &&
          has(twin("ctrl", "cmd"))
        : mods.includes("cmd") && has(twin("cmd", "ctrl"));
      if (!foreign) row.keys.push(prettyKey(b.key));
    }
    byCommand.set(b.command, row);
  }
  const all = [...byCommand.values()].sort((a, b) =>
    a.title.localeCompare(b.title),
  );
  const contexts = [...new Set(all.map((r) => r.category))].sort();
  const q = query.trim().toLowerCase();
  const rows = all.filter((r) => {
    if (context && r.category !== context) return false;
    if (pressed) return r.combos.includes(pressed.combo);
    if (!q) return true;
    return (
      r.title.toLowerCase().includes(q) ||
      r.category.toLowerCase().includes(q) ||
      r.keys.some((k) => k.toLowerCase().includes(q)) ||
      r.command.toLowerCase().includes(q)
    );
  });

  return (
    <div data-shortcut-lookup="">
      <div
        style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}
      >
        <input
          type="search"
          aria-label={t(SHORTCUTS.search)}
          placeholder={t(SHORTCUTS.search)}
          data-setting-control="page.shortcuts"
          data-shortcut-search=""
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setPressed(null);
          }}
          style={{ ...fieldStyle, flex: 1 }}
        />
        <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
          <span>{t(SHORTCUTS.context)}</span>
          <select
            data-shortcut-context=""
            value={context}
            onChange={(e) => setContext(e.currentTarget.value)}
            style={fieldStyle}
          >
            <option value="">{t(SHORTCUTS.allContexts)}</option>
            {contexts.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button
          ref={recorder}
          type="button"
          data-shortcut-recorder={recording ? "recording" : "idle"}
          aria-pressed={recording}
          onClick={() => setRecording((r) => !r)}
          onKeyDown={(e) => {
            if (!recording || e.key === "Escape") return;
            const combo = comboOfEvent(e);
            // The key is the recorder's: no binding runs, no default.
            e.preventDefault();
            e.stopPropagation();
            if (!combo) return;
            const now = registries.keybindings.resolve(e.nativeEvent);
            setPressed({ combo, now: now?.command ?? null });
            setRecording(false);
          }}
          style={{
            ...buttonStyle,
            borderColor: recording ? "var(--pg-focus)" : undefined,
          }}
        >
          {recording ? t(SHORTCUTS.recording) : t(SHORTCUTS.record)}
        </button>
      </div>
      {pressed && (
        <p data-shortcut-pressed={pressed.combo} style={noteStyle}>
          {rows.length
            ? t(SHORTCUTS.pressed, { keys: prettyKey(pressed.combo) })
            : t(SHORTCUTS.notBound, { keys: prettyKey(pressed.combo) })}
        </p>
      )}
      {rows.length === 0 && !pressed ? (
        <p style={noteStyle}>{t(SHORTCUTS.none)}</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {rows.map((r) => (
            <li
              key={r.command}
              data-shortcut-result={r.command}
              style={rowStyle}
            >
              <span style={{ fontWeight: 500 }}>{r.title}</span>
              <span>{r.category}</span>
              <span className="pg-mono-meta">{r.keys.join("  ")}</span>
              {pressed && (
                <span
                  data-shortcut-applies={
                    pressed.now === r.command ? "now" : "context"
                  }
                >
                  {pressed.now === r.command
                    ? t(SHORTCUTS.appliesNow)
                    : t(SHORTCUTS.inContext)}
                </span>
              )}
              {canReveal && (
                <button
                  type="button"
                  data-shortcut-show-in-menu={r.command}
                  onClick={() => {
                    closeSettings(scope, "keep");
                    reveal.reveal({ command: r.command });
                  }}
                  style={buttonStyle}
                >
                  {t(SHORTCUTS.showInMenu)}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <PageNote>{t(SHORTCUTS.note)}</PageNote>
    </div>
  );
}

const fieldStyle: CSSProperties = {
  height: "var(--density-row-h)",
  padding: "0 6px",
  borderRadius: "var(--density-field-radius)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
};

const rowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) auto auto auto",
  gap: 8,
  alignItems: "center",
  padding: "4px 0",
  borderBottom: "1px solid var(--pg-border)",
};

const noteStyle: CSSProperties = {
  margin: "4px 0",
  fontSize: 11,
  color: "var(--pg-text-secondary)",
};
