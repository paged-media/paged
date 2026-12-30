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
// The preview is the engine's answer for the operation Apply sends
// (`artworkColors`, engine ADR 1558): one undo step.
//
// MAP SELECTED ARTWORK (Direct Layout 24.11): a row per colour, Current /
// New / Uses, where New names the target swatch (or its value) and a row
// can be LOCKED, so a protected ink keeps its colour whatever the way.
// Rows that share a destination sit together and the panel says so; the
// focused row shows both ink types, the tints it keeps and its use count,
// and outlines the shapes it paints.

import type {
  BundleHost,
  PanelProps,
  SwatchSummary,
} from "@paged-media/plugin-api";
import {
  HARMONY_RULES,
  parseCssColor,
  rgbToHex,
  wheelColor,
  wheelDragDelta,
  wheelPoint,
  type HarmonyRule,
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
  artworkColors,
  recolorSelection,
  type ArtworkColor,
  type ArtworkColors,
  type RecolorSettings,
  type RecolorWay,
} from "../commands/recolor";
import { affectedOutlines } from "../commands/recolor-affected";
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
  neutrals: "Recolor black, white and grays too",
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
  font: `var(--dock-text, 14px) ${font.sans}`,
};
const chip = (hex: string): React.CSSProperties => ({
  width: 18,
  height: 18,
  borderRadius: 3,
  border: `1px solid ${color.border}`,
  background: hex,
  flex: "none",
});

type Draft = Required<
  Pick<
    RecolorSettings,
    "way" | "rule" | "rotate" | "neutrals" | "count" | "locked" | "spots"
  >
> & { colorGroup: string | null; way: RecolorWay };

const DRAFT: Draft = {
  way: "harmony",
  rule: "complementary",
  rotate: 0,
  neutrals: false,
  count: 3,
  locked: [],
  spots: false,
  colorGroup: null,
};

const settingsOf = ({ colorGroup, ...rest }: Draft): RecolorSettings => ({
  ...rest,
  ...(colorGroup ? { colorGroup } : {}),
});

/** A swatch as a chip shows it. */
interface LibrarySwatch {
  id: string;
  name: string;
  rgb: string;
  model: string;
}

/** The document's swatches with the colours they show. */
async function readLibrary(host: BundleHost): Promise<LibrarySwatch[]> {
  const rows = await host.document.collection<SwatchSummary>("swatches");
  const ids = rows.map((r) => r.selfId);
  const shown = await host.document.swatchDisplay(ids);
  return shown.flatMap((d) => {
    const name = rows.find((r) => r.selfId === d.id)?.name;
    const none = /\/(None|Registration)$/.test(d.id);
    if (name === undefined || none || d.id.startsWith("Gradient/")) return [];
    const model = String(d.model).toLowerCase();
    return [{ id: d.id, name, rgb: d.rgbHex.toUpperCase(), model }];
  });
}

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
    const [art, setArt] = React.useState<ArtworkColors | null>(null);
    /** Counts the reloads: the colours are read again after each. */
    const [round, setRound] = React.useState(0);
    const [library, setLibrary] = React.useState<LibrarySwatch[]>([]);
    const [groups, setGroups] = React.useState<
      { selfId: string; name: string; members?: string[] }[]
    >([]);
    const [request, setRequest] = React.useState<Draft>(DRAFT);
    const [drag, setDrag] = React.useState<[number, number] | null>(null);
    /** The mapping row in focus: its details, and its shapes outlined. */
    const [focused, setFocused] = React.useState<string | null>(null);

    const reload = usePanelReload(host, "recolor", async ({ live }) => {
      const swatches = await readLibrary(host).catch(() => []);
      if (!live()) return;
      const cg = await host.document
        .collection<{ selfId: string; name: string; members?: string[] }>(
          "colorGroups",
        )
        .catch(() => []);
      if (!live()) return;
      setLibrary(swatches);
      setGroups([...cg]);
      setRound((n) => n + 1);
    });
    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    // The colours and what they would become, from the engine.
    React.useEffect(() => {
      if (round === 0) return;
      let live = true;
      void artworkColors(host, settingsOf(request)).then((read) => {
        if (live) setArt(read);
      });
      return () => {
        live = false;
      };
    }, [round, request]);
    const colors = art?.colors ?? [];
    const changes = colors.filter((c) => c.to != null).length;

    // The focused row's shapes, outlined on the canvas (read on focus).
    const painted = colors.find((c) => c.swatch === focused)?.items;
    React.useEffect(() => {
      if (!painted) return;
      const layer = host.overlay.layer();
      let live = true;
      void affectedOutlines(host, painted).then((shapes) => {
        if (live) layer.set(shapes);
      });
      return () => {
        live = false;
        layer.dispose();
      };
    }, [painted]);

    const libraryFor = (): typeof library => {
      if (!request.colorGroup) return library;
      const members = new Set(
        groups.find((g) => g.selfId === request.colorGroup)?.members ?? [],
      );
      return library.filter((l) => members.has(l.id));
    };
    const harmony = (request.way === "harmony" && art?.harmony) || [];
    const locked = new Set(request.locked);
    const set = (patch: Partial<Draft>) => setRequest({ ...request, ...patch });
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
    const swatchOf = (id: string) =>
      library.find((l) => l.id === id) ??
      colors.find((c) => c.swatch === id) ??
      null;
    const inkOf = (model: string) => s.t(model === "spot" ? M.spot : M.process);
    /** What a row becomes: its colour, its name and its ink type. */
    const destinationOf = ({
      to,
      model,
    }: ArtworkColor): {
      key: string;
      rgb: string;
      name: string;
      model: string;
    } | null => {
      if (to == null) return null;
      if (to.startsWith("#")) {
        const spot = model === "spot" && !request.spots;
        const ink = spot ? "spot" : "process";
        return { key: to, rgb: to, name: to, model: ink };
      }
      const sw = swatchOf(to);
      return sw && { key: to, rgb: sw.rgb, name: sw.name, model: sw.model };
    };
    const rows = colors.map((c) => ({
      color: c,
      to: destinationOf(c),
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
        : locked.has(r.color.swatch)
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
    const focusedRow = rows.find((r) => r.color.swatch === focused) ?? null;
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
        className="pg-panel-body"
        data-draw-recolor-panel={colors.length}
        data-draw-recolor-mode={request.way}
        data-draw-recolor-changes={changes}
      >
        <PanelIntro summary={s.t(M.summary)} attr="data-draw-recolor-intro" />
        <div className="pg-row" data-draw-recolor-count>
          {colors.length === 0
            ? s.t(M.none)
            : s.t(M.colors, { n: colors.length })}
        </div>
        <TabList label={s.t(M.mode)}>
          {modes.map(([m, label]) => (
            <Tab
              key={m}
              selected={request.way === m}
              data-draw-recolor-mode-tab={m}
              onClick={() => set({ way: m })}
            >
              {s.t(label)}
            </Tab>
          ))}
        </TabList>
        <TabPanel selected={request.way === "harmony"}>
          <label className="pg-field">
            <span className="pg-field-name">{s.t(M.rule)}</span>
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
            {harmony.map((hex, i) => {
              const [x, y] = wheelPoint(parseCssColor(hex) ?? [0, 0, 0]);
              return (
                <circle
                  key={i}
                  data-draw-recolor-handle={i}
                  cx={WHEEL / 2 + x * R}
                  cy={WHEEL / 2 - y * R}
                  r={i === 0 ? 7 : 5}
                  fill={hex}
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
            checked={request.neutrals}
            onChange={(on) => set({ neutrals: on })}
            inputProps={{ "data-draw-recolor-neutrals": "" } as object}
          />
        </TabPanel>
        <TabPanel selected={request.way === "reduce"}>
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
        <TabPanel selected={request.way === "library"}>
          <label className="pg-field">
            <span className="pg-field-name">{s.t(M.group)}</span>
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
          <div className="pg-row" data-draw-recolor-library-swatches>
            {libraryFor().map((l) => (
              <span
                key={l.id}
                style={chip(l.rgb)}
                title={`${l.name} · ${l.rgb}`}
              />
            ))}
          </div>
        </TabPanel>

        {colors.some((c) => c.model === "spot") && (
          <Checkbox
            label={s.t(M.convertSpots)}
            checked={request.spots}
            onChange={(on) => set({ spots: on })}
            inputProps={{ "data-draw-recolor-convert-spots": "" } as object}
          />
        )}
        <div className="pg-row pg-panel-heading">{s.t(M.map)}</div>
        <div className="pg-row pg-panel-note">
          <span style={{ flex: 1 }}>{s.t(M.current)}</span>
          <span style={{ flex: 1 }}>{s.t(M.next)}</span>
          <span style={{ width: 52, textAlign: "right" }}>{s.t(M.uses)}</span>
          <span style={{ width: 56 }} />
        </div>
        <ChoiceGroup label={s.t(M.map)} data-draw-recolor-rows>
          {ordered.map(({ color: c, to }) => {
            const isLocked = locked.has(c.swatch);
            return (
              <ChoiceRow
                key={c.swatch}
                checked={focused === c.swatch}
                style={{
                  ...rowStyle,
                  cursor: "pointer",
                  fontWeight: focused === c.swatch ? 600 : 400,
                }}
                data-draw-recolor-row={c.swatch}
                data-draw-recolor-to={to?.rgb ?? ""}
                data-draw-recolor-locked={isLocked ? "true" : "false"}
                onFocus={() => setFocused(c.swatch)}
                onChoose={() => setFocused(c.swatch)}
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
                  data-draw-recolor-new={c.swatch}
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
                  data-draw-recolor-uses={c.swatch}
                >
                  {c.uses}
                </span>
                <button
                  type="button"
                  style={{ width: 56 }}
                  aria-pressed={isLocked}
                  title={s.t(M.lockHint, { name: c.name })}
                  data-draw-recolor-lock={c.swatch}
                  onClick={() => toggleLock(c.swatch)}
                >
                  {s.t(isLocked ? M.unlock : M.lock)}
                </button>
              </ChoiceRow>
            );
          })}
        </ChoiceGroup>
        {focusedRow && (
          <div className="pg-row pg-panel-note" data-draw-recolor-detail>
            {describe(focusedRow.color)} →{" "}
            {locked.has(focusedRow.color.swatch)
              ? s.t(M.locked)
              : focusedRow.to
                ? `${focusedRow.to.name} · ${inkOf(focusedRow.to.model)}`
                : s.t(M.unchanged)}{" "}
            · {s.t(M.usesCount, { n: focusedRow.color.uses })}
          </div>
        )}
        {shared.length > 0 && (
          <div className="pg-row pg-panel-note" data-draw-recolor-shared>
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
        <div className="pg-row">
          <button
            type="button"
            data-draw-recolor-reset
            onClick={() => setRequest(DRAFT)}
          >
            {s.t(M.reset)}
          </button>
          <button
            type="button"
            title={s.t(M.applyHint)}
            data-draw-recolor-apply
            disabled={changes === 0}
            onClick={() =>
              void run(() => recolorSelection(host, settingsOf(request)))
            }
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
