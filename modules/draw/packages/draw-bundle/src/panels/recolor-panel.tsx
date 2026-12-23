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

// The RECOLOR ARTWORK panel (WP6.5) — Illustrator's Recolor Artwork
// dialog as a panel (the contract has no modal dialog door; the menu row
// raises this panel, the "…" rule). It shows the selection's COLOUR
// GROUP — every swatch its fills, strokes, gradient stops and appearance
// layers use, heaviest first — and, row by row, what each becomes under
// the chosen way:
//   · HARMONY — a rule and an HSB WHEEL. The harmony's colours sit on the
//     wheel as handles; dragging any of them turns the whole harmony (the
//     relations hold), which is what the base handle does in Illustrator;
//   · REDUCE — to N colours (deterministic Lab k-means);
//   · LIBRARY — to the nearest swatch of a colour group, or of every
//     document swatch.
// The preview IS the plan Apply sends (`recolorTargetsFor`, pure), and
// Apply is one batch: one undo step.
//
// MAP SELECTED ARTWORK (Direct Layout 24.11): a row per colour, Current /
// New / Uses, where New names the target swatch (or its value) and a row
// can be LOCKED, so a protected ink keeps its colour whatever the way.
// Rows that share a destination sit together and the panel says so; the
// focused row shows both ink types, the tints it keeps and its use count,
// and outlines the shapes it paints.

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import {
  HARMONY_RULES,
  rgbToHex,
  wheelColor,
  wheelDragDelta,
  wheelPoint,
  type HarmonyRule,
  type Rgb,
} from "@paged-media/vector-geometry";
import {
  About,
  Checkbox,
  ChoiceGroup,
  ChoiceRow,
  color,
  FieldSelect,
  font,
  Refusal,
  Tab,
  TabList,
  TabPanel,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import * as React from "react";

import {
  applyRecolorArtwork,
  readArtworkColors,
  recolorTargetsFor,
  requestHarmony,
  RECOLOR_DEFAULTS,
  type ArtworkColor,
  type PaintSlot,
  type RecolorRequest,
  type RecolorTarget,
} from "../commands/recolor";
import { affectedOutlines, elementsUsing } from "../commands/recolor-affected";
import { NumberRow, PanelIntro } from "./panel-parts";
import { usePanelReload } from "./use-panel-reload";

const M = defineMessages("draw.recolorPanel", {
  title: "Recolor artwork",
  summary:
    "Recolor the selection: pick a harmony and turn it on the wheel, reduce it to fewer colors, or map it onto a swatch library.",
  colors: "{n, plural, one {# color} other {# colors}} in the selection",
  none: "Select artwork to recolor.",
  mode: "Recolor by",
  map: "Map selected artwork",
  uses: "Uses",
  usesCount: "{n, plural, one {# use} other {# uses}}",
  locked: "Locked",
  lock: "Lock",
  unlock: "Unlock",
  lockHint: "Keep {name} as it is, whatever the way",
  spot: "Spot",
  process: "Process",
  tint: "{n}% tint",
  shared:
    "{n, plural, =2 {Two source colors} other {# source colors}} now share {name}.",
  sharedRest: "The remaining artwork keeps its colors.",
  harmony: "Harmony",
  reduce: "Reduce colors",
  library: "Library",
  rule: "Rule",
  rotate: "Rotation",
  neutrals: "Recolor black, white and greys too",
  convertSpots: "Convert spot colors to process",
  count: "Number of colors",
  group: "Swatches",
  allSwatches: "All document swatches",
  current: "Current",
  next: "New",
  unchanged: "unchanged",
  apply: "Apply colors",
  applyHint: "Recolor the selection as previewed (one undo step)",
  reset: "Reset",
  note: "Each color in the selection is replaced in the selection only: new swatches are created and the selection's fills, strokes, gradients and appearance layers are pointed at them, so other artwork keeps its colors. An object's tint is kept, so a tint of a spot color becomes the same tint of its replacement, and a spot color's replacement is a spot color. Reducing and library recoloring reuse existing swatches.",
});

const RULE_NAMES = defineMessages("draw.harmonyRule", {
  complementary: "Complementary",
  analogous: "Analogous",
  triadic: "Triad",
  splitComplementary: "Split complementary",
  tetradic: "Tetrad",
  monochromatic: "Monochromatic",
  shades: "Shades",
  tints: "Tints",
});

export const RECOLOR_PANEL_NOTE = M.note;
export const harmonyRuleLabel = (rule: HarmonyRule): string =>
  t(RULE_NAMES[rule]);

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `12px ${font.sans}`,
};
const chip = (c: Rgb | null): React.CSSProperties => ({
  width: 18,
  height: 18,
  borderRadius: 3,
  border: `1px solid ${color.border}`,
  background: c ? rgbToHex(c) : "transparent",
  flex: "none",
});

const tabStyle = (on: boolean): React.CSSProperties => ({
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 4px",
  font: `12px ${font.sans}`,
  fontWeight: on ? 600 : 400,
  color: color.fg,
});

const WHEEL = 150;
const R = WHEEL / 2 - 6;

/** The wheel's hue ring, as 72 wedges (SVG has no conic gradient). */
function WheelRing(): React.ReactElement {
  const wedges: React.ReactElement[] = [];
  for (let i = 0; i < 72; i++) {
    const a0 = (i * 5 * Math.PI) / 180;
    const a1 = ((i + 1) * 5 * Math.PI) / 180;
    const c = wheelColor(Math.cos((a0 + a1) / 2), Math.sin((a0 + a1) / 2), 1);
    const p = (a: number, r: number) =>
      `${WHEEL / 2 + Math.cos(a) * r},${WHEEL / 2 - Math.sin(a) * r}`;
    wedges.push(
      <path
        key={i}
        d={`M${p(a0, 0)} L${p(a0, R)} A${R},${R} 0 0,0 ${p(a1, R)} Z`}
        fill={rgbToHex(c)}
        stroke={rgbToHex(c)}
      />,
    );
  }
  return <g>{wedges}</g>;
}

export function makeRecolorPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [colors, setColors] = React.useState<ArtworkColor[]>([]);
    const [slots, setSlots] = React.useState<PaintSlot[]>([]);
    const [library, setLibrary] = React.useState<
      { ref: string; name: string; rgb: Rgb; model: string }[]
    >([]);
    const [groups, setGroups] = React.useState<
      { selfId: string; name: string; members?: string[] }[]
    >([]);
    const [request, setRequest] = React.useState<RecolorRequest>({
      ...RECOLOR_DEFAULTS,
      map: {},
    });
    const [drag, setDrag] = React.useState<[number, number] | null>(null);
    /** The mapping row in focus: its details, and its shapes outlined. */
    const [focused, setFocused] = React.useState<string | null>(null);

    const reload = usePanelReload(host, "recolor", async ({ live }) => {
      const read = await readArtworkColors(host);
      if (!live()) return;
      const cg = await host.document
        .collection<{ selfId: string; name: string; members?: string[] }>(
          "colorGroups",
        )
        .catch(() => []);
      if (!live()) return;
      setColors(read.colors);
      setSlots(read.slots);
      setLibrary(read.swatches);
      setGroups([...cg]);
    });
    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    // The focused row's shapes, outlined on the canvas (read on focus).
    React.useEffect(() => {
      if (!focused) return;
      const layer = host.overlay.layer();
      let live = true;
      void affectedOutlines(host, elementsUsing(slots, focused)).then(
        (shapes) => {
          if (live) layer.set(shapes);
        },
      );
      return () => {
        live = false;
        layer.dispose();
      };
    }, [focused, slots]);

    const libraryFor = (): typeof library => {
      if (!request.colorGroup) return library;
      const members = new Set(
        groups.find((g) => g.selfId === request.colorGroup)?.members ?? [],
      );
      return library.filter((l) => members.has(l.ref));
    };
    const targets = recolorTargetsFor(colors, request, libraryFor());
    const harmony =
      request.mode === "harmony" ? requestHarmony(colors, request) : [];
    const locked = new Set(request.locked ?? []);
    const set = (patch: Partial<RecolorRequest>) =>
      setRequest({ ...request, ...patch });
    const toggleLock = (ref: string) =>
      set({
        locked: locked.has(ref)
          ? [...locked].filter((r) => r !== ref)
          : [...locked, ref],
      });
    const toUnit = (e: React.PointerEvent<SVGSVGElement>): [number, number] => {
      const box = e.currentTarget.getBoundingClientRect();
      const x = (e.clientX - box.left - WHEEL / 2) / R;
      const y = -(e.clientY - box.top - WHEEL / 2) / R;
      return [x, y];
    };
    const swatchOf = (ref: string) =>
      library.find((l) => l.ref === ref) ??
      colors.find((c) => c.ref === ref) ??
      null;
    const inkOf = (model: string) => s.t(model === "spot" ? M.spot : M.process);
    /** What a row becomes: its colour, its name and its ink type. */
    const destinationOf = (
      c: ArtworkColor,
      target: RecolorTarget | undefined,
    ): { key: string; rgb: Rgb; name: string; model: string } | null => {
      if (!target) return null;
      if (target.kind === "rgb") {
        const hex = rgbToHex(target.rgb);
        // A spot's replacement is minted as a spot (module header).
        return { key: hex, rgb: target.rgb, name: hex, model: c.model };
      }
      const sw = swatchOf(target.ref);
      return sw
        ? { key: target.ref, rgb: sw.rgb, name: sw.name, model: sw.model }
        : null;
    };
    const rows = colors.map((c) => ({
      color: c,
      to: destinationOf(c, targets.get(c.ref)),
    }));
    // Rows sharing a destination sit together, in the order the first of
    // them comes; unchanged and locked rows follow.
    const firstAt = new Map<string, number>();
    rows.forEach((r, i) => {
      if (r.to && !firstAt.has(r.to.key)) firstAt.set(r.to.key, i);
    });
    const rank = (r: (typeof rows)[number], i: number) =>
      r.to
        ? firstAt.get(r.to.key)!
        : locked.has(r.color.ref)
          ? rows.length * 2 + i
          : rows.length + i;
    const ordered = rows
      .map((r, i) => ({ r, k: rank(r, i), i }))
      .sort((a, b) => a.k - b.k || a.i - b.i)
      .map((x) => x.r);
    const shared = [...firstAt.keys()]
      .map((key) => ({
        key,
        sources: rows.filter((r) => r.to?.key === key),
      }))
      .filter((g) => g.sources.length > 1);
    const focusedRow = rows.find((r) => r.color.ref === focused) ?? null;
    const describe = (c: ArtworkColor) =>
      [
        c.name,
        inkOf(c.model),
        ...(c.tints ?? []).map((n) => s.t(M.tint, { n })),
      ].join(" · ");

    const modes = [
      ["library", M.library],
      ["harmony", M.harmony],
      ["reduce", M.reduce],
    ] as const;

    return (
      <div
        style={{ padding: 12 }}
        data-draw-recolor-panel={colors.length}
        data-draw-recolor-mode={request.mode}
        data-draw-recolor-changes={targets.size}
      >
        <PanelIntro summary={s.t(M.summary)} attr="data-draw-recolor-intro" />
        <div style={rowStyle} data-draw-recolor-count>
          {colors.length === 0
            ? s.t(M.none)
            : s.t(M.colors, { n: colors.length })}
        </div>
        <TabList label={s.t(M.mode)} style={{ ...rowStyle, paddingTop: 6 }}>
          {modes.map(([m, label]) => (
            <Tab
              key={m}
              selected={request.mode === m}
              style={tabStyle(request.mode === m)}
              data-draw-recolor-mode-tab={m}
              onClick={() => set({ mode: m })}
            >
              {s.t(label)}
            </Tab>
          ))}
        </TabList>
        <TabPanel selected={request.mode === "harmony"}>
          <label style={rowStyle}>
            <span style={{ flex: 1 }}>{s.t(M.rule)}</span>
            <FieldSelect
              aria-label={s.t(M.rule)}
              data-draw-recolor-rule
              value={request.rule}
              onChange={(e) => set({ rule: e.target.value as HarmonyRule })}
            >
              {HARMONY_RULES.map((rule) => (
                <option key={rule} value={rule}>
                  {s.t(RULE_NAMES[rule])}
                </option>
              ))}
            </FieldSelect>
          </label>
          <svg
            width={WHEEL}
            height={WHEEL}
            style={{
              display: "block",
              margin: "6px auto",
              touchAction: "none",
            }}
            data-draw-recolor-wheel
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setDrag(toUnit(e));
            }}
            onPointerMove={(e) => {
              if (!drag) return;
              const now = toUnit(e);
              set({ rotate: request.rotate + wheelDragDelta(drag, now) });
              setDrag(now);
            }}
            onPointerUp={() => setDrag(null)}
          >
            <WheelRing />
            {harmony.map((c, i) => {
              const [x, y] = wheelPoint(c);
              return (
                <circle
                  key={i}
                  data-draw-recolor-handle={i}
                  cx={WHEEL / 2 + x * R}
                  cy={WHEEL / 2 - y * R}
                  r={i === 0 ? 7 : 5}
                  fill={rgbToHex(c)}
                  stroke="#fff"
                  strokeWidth={2}
                />
              );
            })}
          </svg>
          <NumberRow
            host={host}
            label={s.t(M.rotate)}
            value={Math.round(request.rotate)}
            suffix="°"
            attr={["data-draw-recolor-rotate", ""]}
            onCommit={(v) => set({ rotate: v })}
          />
          <Checkbox
            label={s.t(M.neutrals)}
            checked={request.recolorNeutrals}
            onChange={(on) => set({ recolorNeutrals: on })}
            inputProps={{ "data-draw-recolor-neutrals": "" } as object}
          />
        </TabPanel>
        <TabPanel selected={request.mode === "reduce"}>
          <NumberRow
            host={host}
            label={s.t(M.count)}
            value={request.count}
            min={1}
            max={Math.max(1, colors.length)}
            attr={["data-draw-recolor-reduce", ""]}
            onCommit={(v) => set({ count: Math.max(1, Math.round(v)) })}
          />
        </TabPanel>
        <TabPanel selected={request.mode === "library"}>
          <label style={rowStyle}>
            <span style={{ flex: 1 }}>{s.t(M.group)}</span>
            <FieldSelect
              aria-label={s.t(M.group)}
              data-draw-recolor-library
              value={request.colorGroup ?? ""}
              onChange={(e) => set({ colorGroup: e.target.value || null })}
            >
              <option value="">{s.t(M.allSwatches)}</option>
              {groups.map((g) => (
                <option key={g.selfId} value={g.selfId}>
                  {g.name}
                </option>
              ))}
            </FieldSelect>
          </label>
          <div
            style={{ ...rowStyle, flexWrap: "wrap" }}
            data-draw-recolor-library-swatches
          >
            {libraryFor().map((l) => (
              <span
                key={l.ref}
                style={chip(l.rgb)}
                title={`${l.name} · ${rgbToHex(l.rgb)}`}
              />
            ))}
          </div>
        </TabPanel>

        {colors.some((c) => c.model === "spot") && (
          <Checkbox
            label={s.t(M.convertSpots)}
            checked={request.convertSpots}
            onChange={(on) => set({ convertSpots: on })}
            inputProps={{ "data-draw-recolor-convert-spots": "" } as object}
          />
        )}
        <div style={{ ...rowStyle, fontWeight: 600, paddingTop: 8 }}>
          {s.t(M.map)}
        </div>
        <div style={{ ...rowStyle, opacity: 0.65 }}>
          <span style={{ flex: 1 }}>{s.t(M.current)}</span>
          <span style={{ flex: 1 }}>{s.t(M.next)}</span>
          <span style={{ width: 52, textAlign: "right" }}>{s.t(M.uses)}</span>
          <span style={{ width: 56 }} />
        </div>
        <ChoiceGroup label={s.t(M.map)} data-draw-recolor-rows>
          {ordered.map(({ color: c, to }) => {
            const isLocked = locked.has(c.ref);
            return (
              <ChoiceRow
                key={c.ref}
                checked={focused === c.ref}
                style={{
                  ...rowStyle,
                  cursor: "pointer",
                  fontWeight: focused === c.ref ? 600 : 400,
                }}
                data-draw-recolor-row={c.ref}
                data-draw-recolor-to={to && !isLocked ? rgbToHex(to.rgb) : ""}
                data-draw-recolor-locked={isLocked ? "true" : "false"}
                onFocus={() => setFocused(c.ref)}
                onChoose={() => setFocused(c.ref)}
              >
                <span
                  style={{
                    flex: 1,
                    display: "flex",
                    gap: 4,
                    alignItems: "center",
                    overflow: "hidden",
                  }}
                >
                  <span style={chip(c.rgb)} title={c.name} />
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {c.name}
                  </span>
                </span>
                <span
                  style={{ flex: 1, display: "flex", gap: 4 }}
                  data-draw-recolor-new={c.ref}
                >
                  {isLocked ? (
                    <span style={{ opacity: 0.7 }}>{s.t(M.locked)}</span>
                  ) : to ? (
                    <>
                      <span style={chip(to.rgb)} />
                      <span>{to.name}</span>
                    </>
                  ) : (
                    <span style={{ opacity: 0.6 }}>{s.t(M.unchanged)}</span>
                  )}
                </span>
                <span
                  style={{ width: 52, textAlign: "right" }}
                  className="pg-value"
                  data-draw-recolor-uses={c.ref}
                >
                  {c.weight}
                </span>
                <button
                  type="button"
                  style={{ width: 56 }}
                  aria-pressed={isLocked}
                  title={s.t(M.lockHint, { name: c.name })}
                  data-draw-recolor-lock={c.ref}
                  onClick={() => toggleLock(c.ref)}
                >
                  {s.t(isLocked ? M.unlock : M.lock)}
                </button>
              </ChoiceRow>
            );
          })}
        </ChoiceGroup>
        {focusedRow && (
          <div
            style={{ ...rowStyle, opacity: 0.8, flexWrap: "wrap" }}
            data-draw-recolor-detail
          >
            {describe(focusedRow.color)} →{" "}
            {locked.has(focusedRow.color.ref)
              ? s.t(M.locked)
              : focusedRow.to
                ? `${focusedRow.to.name} · ${inkOf(focusedRow.to.model)}`
                : s.t(M.unchanged)}{" "}
            · {s.t(M.usesCount, { n: focusedRow.color.weight })}
          </div>
        )}
        {shared.length > 0 && (
          <div style={{ ...rowStyle, opacity: 0.8 }} data-draw-recolor-shared>
            {shared
              .map((g) =>
                s.t(M.shared, {
                  n: g.sources.length,
                  name: g.sources[0]!.to!.name,
                }),
              )
              .join(" ")}{" "}
            {s.t(M.sharedRest)}
          </div>
        )}
        <div style={{ ...rowStyle, paddingTop: 8 }}>
          <button
            type="button"
            data-draw-recolor-reset
            onClick={() => setRequest({ ...RECOLOR_DEFAULTS, map: {} })}
          >
            {s.t(M.reset)}
          </button>
          <button
            type="button"
            title={s.t(M.applyHint)}
            data-draw-recolor-apply
            disabled={targets.size === 0}
            onClick={() => void run(() => applyRecolorArtwork(host, request))}
          >
            {s.t(M.apply)}
          </button>
        </div>
        <Refusal text={refusal} />
        <About attr="data-draw-recolor-note">{s.t(RECOLOR_PANEL_NOTE)}</About>
      </div>
    );
  };
  return { title: t(M.title), component: Component, defaultDock: "right" };
}
