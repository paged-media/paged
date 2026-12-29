/*
 * This file is part of paged (https://paged.media).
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

// BRUSH PRESETS — the preset library (`brush-presets.ts`) as one list:
// each row is a preset's tip sample and name, one selection target.
// Focusing a row previews that preset (its tip and settings, below the
// list); Enter, Space or a click applies it. F2 or the row menu renames
// in place; the menu also moves and deletes. Define Brush Preset turns
// the selection's pixels into a sampled tip; Import reads an `.abr` or
// this bundle's own JSON; Export writes either, and before an `.abr`
// export the panel lists what `.abr` cannot carry (brush-preset-export).
//
// `BrushPresetsView` holds only view state (the query, the previewed
// row, the row being renamed, the open menu, the export format);
// `makeBrushPresetsPanel` connects it to the session.

import { useState, type KeyboardEvent } from "react";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import {
  ChoiceGroup,
  ChoiceRow,
  FieldInput,
  FieldSelect,
  MenuButton,
  space,
} from "@paged-media/panel-kit";

import { abrOmissions, type AbrOmission } from "../brush-preset-export";
import type { UserBrushPreset } from "../brush-presets";
import { TipSample } from "./brush-tip-sample";
import { note, row } from "./sections/styles";

export const BRUSH_PRESETS_PANEL_ID = "media.paged.image.panel.brushPresets";

/** The session members this panel reads and calls. */
export interface BrushPresetsSession {
  state(): {
    brushPresets: readonly UserBrushPreset[];
    brushPresetActive: string | null;
  };
  defineBrushPreset(name?: string): Promise<boolean>;
  applyUserPreset(id: string): boolean;
  renameBrushPreset(id: string, name: string): void;
  deleteBrushPreset(id: string): void;
  moveBrushPreset(from: number, to: number): void;
  importBrushPresets(): Promise<boolean>;
  exportBrushPresets(format: "abr" | "json"): Promise<boolean>;
  onDidChange(listener: () => void): { dispose(): void };
}

const M = defineMessages("image.brushPresetsPanel", {
  empty: "No presets. Define one from a selection, or import a library.",
  find: "Find a brush preset",
  noMatch: "No preset matches “{query}”.",
  list: "Brush presets",
  define: "Define from selection",
  defineTitle:
    "Define brush preset: the selection's pixels become a sampled tip (dark paints, light is clear).",
  import: "Import…",
  importTitle: "Import an .abr library or a paged brush preset file",
  rename: "Name of {name}",
  renameItem: "Rename",
  renameHint: "F2 renames the focused preset.",
  more: "More for {name}",
  moveUp: "Move up",
  moveDown: "Move down",
  delete: "Delete",
  sampledTip: "sampled tip",
  roundTip: "round tip",
  summary: "{size} px",
  preview: "Preview · {name}",
  previewSettings: "Hardness {hardness}% · Spacing {spacing}%",
  active: "Active",
  use: "Use preset",
  library: "Library files",
  format: "Export format",
  formatJson: "Paged presets · JSON",
  formatAbr: "Photoshop · ABR",
  formatNote:
    "JSON keeps every setting. ABR export lists any unsupported settings first.",
  abrKeepsAll: "ABR keeps every setting of these presets.",
  abrLeavesOut: "ABR leaves out:",
  omitted: "{name} · {settings}",
  omitTexture: "Texture",
  omitDualTip: "Dual brush tip image",
  omitSymmetry: "Symmetry",
  omitLockAlpha: "Lock transparent pixels",
  export: "Export",
});

const OMISSION: Record<AbrOmission, (typeof M)[keyof typeof M]> = {
  texture: M.omitTexture,
  dualTip: M.omitDualTip,
  symmetry: M.omitSymmetry,
  lockAlpha: M.omitLockAlpha,
};

/** The line under a preset's name: its size and its kind of tip. */
export function presetSummary(p: UserBrushPreset): string {
  return [
    t(M.summary, { size: Math.round(p.params.size) }),
    t(p.dynamics.bitmap ? M.sampledTip : M.roundTip),
  ].join(" · ");
}

/** Focus the rename field once, when it mounts. */
function focusOnMount(el: HTMLInputElement | null) {
  if (!el) return;
  el.focus();
  el.select();
}

export interface BrushPresetsViewProps {
  presets: readonly UserBrushPreset[];
  active: string | null;
  disabled: boolean;
  onApply: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onDefine: () => void;
  onImport: () => void;
  onExport: (format: "abr" | "json") => void;
}

export function BrushPresetsView(p: BrushPresetsViewProps) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [format, setFormat] = useState<"abr" | "json">("json");
  const last = p.presets.length - 1;
  const needle = query.trim().toLowerCase();
  const shown = p.presets.filter(
    (preset) => !needle || preset.name.toLowerCase().includes(needle),
  );
  const previewed =
    p.presets.find((preset) => preset.id === focused) ??
    p.presets.find((preset) => preset.id === p.active) ??
    null;
  const omissions = p.presets
    .map((preset) => ({ preset, out: abrOmissions(preset) }))
    .filter((o) => o.out.length > 0);

  const commitRename = (preset: UserBrushPreset, name: string) => {
    setRenaming(null);
    if (name.trim() && name !== preset.name) p.onRename(preset.id, name);
  };
  const onRowKey = (id: string) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "F2" && e.target === e.currentTarget) {
      e.preventDefault();
      setRenaming(id);
    }
  };

  return (
    <div data-brush-presets className="pg-panel-body">
      <FieldInput
        type="search"
        aria-label={t(M.find)}
        placeholder={t(M.find)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-brush-preset-find
        className="pg-input"
        style={{ width: "100%" }}
      />
      {p.presets.length === 0 ? (
        <div className="pg-panel-note" data-brush-presets-empty>
          {t(M.empty)}
        </div>
      ) : shown.length === 0 ? (
        <div className="pg-panel-note" data-brush-presets-no-match>
          {t(M.noMatch, { query: query.trim() })}
        </div>
      ) : (
        <ChoiceGroup label={t(M.list)} data-brush-preset-list>
          {shown.map((preset) => {
            const i = p.presets.indexOf(preset);
            const active = preset.id === p.active;
            return (
              <ChoiceRow
                key={preset.id}
                checked={active}
                onChoose={() => p.onApply(preset.id)}
                onFocus={(e) => {
                  if (e.target === e.currentTarget) setFocused(preset.id);
                }}
                onKeyDown={onRowKey(preset.id)}
                style={{
                  ...row,
                  position: "relative",
                  cursor: "pointer",
                  fontWeight: active ? 600 : 400,
                }}
                data-brush-preset-row={preset.id}
                data-brush-preset-active={active ? "" : undefined}
                data-brush-preset-previewed={
                  previewed?.id === preset.id ? "" : undefined
                }
              >
                <TipSample
                  hardness={preset.params.hardness}
                  dynamics={preset.dynamics}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  {renaming === preset.id ? (
                    <FieldInput
                      ref={focusOnMount}
                      type="text"
                      defaultValue={preset.name}
                      aria-label={t(M.rename, { name: preset.name })}
                      data-brush-preset-name={preset.id}
                      className="pg-input"
                      style={{ width: "100%" }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== "Escape") return;
                        e.preventDefault();
                        e.stopPropagation();
                        const field = e.currentTarget;
                        // Settled here: the blur that moving focus back to
                        // the row causes must not commit a second time.
                        field.dataset.settled = "";
                        if (e.key === "Enter")
                          commitRename(preset, field.value);
                        else setRenaming(null);
                        field.closest<HTMLElement>('[role="radio"]')?.focus();
                      }}
                      onBlur={(e) => {
                        if (e.currentTarget.dataset.settled === undefined)
                          commitRename(preset, e.currentTarget.value);
                      }}
                    />
                  ) : (
                    <span data-brush-preset-label={preset.id}>
                      {preset.name}
                    </span>
                  )}
                  <span
                    style={{ ...note, display: "block" }}
                    data-brush-preset-summary={preset.id}
                  >
                    {presetSummary(preset)}
                  </span>
                </span>
                {active ? (
                  <span className="pg-panel-note" data-brush-preset-active-mark>
                    {t(M.active)}
                  </span>
                ) : null}
                <MenuButton
                  label={t(M.more, { name: preset.name })}
                  triggerData={{ "data-brush-preset-more": preset.id }}
                  menuData={{ "data-brush-preset-menu": preset.id }}
                  items={[
                    {
                      id: "rename",
                      label: t(M.renameItem),
                      data: { "data-brush-preset-rename": preset.id },
                      onSelect: () => setRenaming(preset.id),
                    },
                    {
                      id: "up",
                      label: t(M.moveUp),
                      disabled: i === 0,
                      data: { "data-brush-preset-up": preset.id },
                      onSelect: () => p.onMove(i, i - 1),
                    },
                    {
                      id: "down",
                      label: t(M.moveDown),
                      disabled: i === last,
                      data: { "data-brush-preset-down": preset.id },
                      onSelect: () => p.onMove(i, i + 1),
                    },
                    {
                      id: "delete",
                      label: t(M.delete),
                      data: { "data-brush-preset-delete": preset.id },
                      onSelect: () => p.onDelete(preset.id),
                    },
                  ]}
                >
                  ⋯
                </MenuButton>
              </ChoiceRow>
            );
          })}
        </ChoiceGroup>
      )}
      {p.presets.length > 0 ? (
        <div className="pg-panel-note">{t(M.renameHint)}</div>
      ) : null}

      {previewed ? (
        <div data-brush-preset-preview={previewed.id}>
          <div className="pg-panel-heading">
            {t(M.preview, { name: previewed.name })}
          </div>
          <div className="pg-row">
            <TipSample
              hardness={previewed.params.hardness}
              dynamics={previewed.dynamics}
              size={48}
            />
            <span style={{ flex: 1 }}>
              <span style={{ display: "block" }}>
                {presetSummary(previewed)}
              </span>
              <span className="pg-panel-note">
                {t(M.previewSettings, {
                  hardness: Math.round(previewed.params.hardness * 100),
                  spacing: Math.round(previewed.params.spacing * 100),
                })}
              </span>
            </span>
          </div>
          <div className="pg-row">
            <button
              type="button"
              data-brush-preset-use={previewed.id}
              disabled={previewed.id === p.active}
              onClick={() => p.onApply(previewed.id)}
            >
              {t(M.use)}
            </button>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", gap: space[1], flexWrap: "wrap" }}>
        <button
          type="button"
          title={t(M.defineTitle)}
          disabled={p.disabled}
          data-brush-preset-define
          onClick={() => p.onDefine()}
        >
          {t(M.define)}
        </button>
      </div>

      <div className="pg-panel-heading">{t(M.library)}</div>
      <div className="pg-field">
        <span className="pg-field-name">{t(M.format)}</span>
        <FieldSelect
          aria-label={t(M.format)}
          value={format}
          data-brush-preset-format
          onChange={(e) => setFormat(e.target.value as "abr" | "json")}
        >
          <option value="json">{t(M.formatJson)}</option>
          <option value="abr">{t(M.formatAbr)}</option>
        </FieldSelect>
      </div>
      <div className="pg-panel-note" data-brush-preset-format-note>
        {t(M.formatNote)}
      </div>
      {format === "abr" && p.presets.length > 0 ? (
        omissions.length === 0 ? (
          <div className="pg-panel-note" data-brush-preset-abr-keeps-all>
            {t(M.abrKeepsAll)}
          </div>
        ) : (
          <div data-brush-preset-abr-omits>
            <div className="pg-panel-note">{t(M.abrLeavesOut)}</div>
            {omissions.map(({ preset, out }) => (
              <div
                key={preset.id}
                className="pg-panel-note"
                data-brush-preset-abr-omit={preset.id}
              >
                {t(M.omitted, {
                  name: preset.name,
                  settings: out.map((o) => t(OMISSION[o])).join(", "),
                })}
              </div>
            ))}
          </div>
        )
      ) : null}
      <div style={{ display: "flex", gap: space[1], flexWrap: "wrap" }}>
        <button
          type="button"
          title={t(M.importTitle)}
          data-brush-preset-import
          onClick={() => p.onImport()}
        >
          {t(M.import)}
        </button>
        <button
          type="button"
          disabled={p.presets.length === 0}
          data-brush-preset-export={format}
          onClick={() => p.onExport(format)}
        >
          {t(M.export)}
        </button>
      </div>
    </div>
  );
}

/** The connected panel. */
export function makeBrushPresetsPanel(session: BrushPresetsSession) {
  // A declaration, so the React Compiler sees the component.
  function BrushPresetsPanel() {
    const live = useLive(session, onDidChangeOf);
    useStrings();
    const s = live.state();
    return (
      <BrushPresetsView
        presets={s.brushPresets}
        active={s.brushPresetActive}
        disabled={false}
        onApply={(id) => session.applyUserPreset(id)}
        onRename={(id, name) => session.renameBrushPreset(id, name)}
        onDelete={(id) => session.deleteBrushPreset(id)}
        onMove={(from, to) => session.moveBrushPreset(from, to)}
        onDefine={() => void session.defineBrushPreset()}
        onImport={() => void session.importBrushPresets()}
        onExport={(format) => void session.exportBrushPresets(format)}
      />
    );
  }
  return BrushPresetsPanel;
}
