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

// The Fill and stroke picker's Harmony tab (Direct Layout 19.05; was the
// Color wheel panel, `paged.color-wheel`, with its Color guide section). It
// loads the first time the tab opens.
//
//   · THE BASE is the destination's colour as the document shows it (the
//     headline's text fill, the frame's stroke), or a hex typed in the base
//     field, which then stays until "Use the destination's color".
//   · THE HARMONY POINTS are one radio group: the arrow keys, Home and End
//     move among them, a click selects. Selecting a point (or one of its
//     variations) previews that one colour here; hovering previews it too.
//     Nothing is written by selecting.
//   · COPY HEX, APPLY and SAVE HARMONY are separate, explicit actions. Apply
//     paints the destination with the selected colour, through a swatch
//     named for its hex (found or created). Save harmony names a colour
//     group: a group of that name, or swatches of these colours, already in
//     the document are offered for reuse first, never duplicated
//     (`harmony-model.ts`). After a save or an apply the focus goes back to
//     the destination's fill or stroke control.
//   · A colour outside the output profile says so, with the engine's print
//     equivalent beside the source.
//   · EACH HANDLE HAS A NAMED FIELD (Direct Layout 11.28): the base is
//     "Base color", the complement's other point "Opposite", the others
//     "Color n", each with its hex and its RGB values. A hex typed in the
//     base field moves the harmony as soon as it is a colour.
//   · ADD COLORS adds the colours that are not swatches yet, one undo
//     step; how many is shown before it writes.

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";

import {
  Icon,
  useCanvasClient,
  useCollection,
  type ColorDestination,
} from "@paged-media/shell";
import {
  FieldInput,
  FieldSelect,
  Refusal,
  StatusLine,
  refusalText,
} from "@paged-media/panel-kit";
import type {
  CanvasClient,
  ColorGroupSummary,
  SwatchSummary,
} from "@paged-media/client";
import {
  HARMONY_RULES,
  harmonyOf,
  hexToRgb,
  hsbToRgb,
  rgbToHex,
  rgbToHsb,
  sameRgb,
  type HarmonyRule,
  type Rgb,
} from "@paged-media/helpers";
import {
  VARIATION_KINDS,
  variationsOf,
  type VariationKind,
} from "@paged-media/vector-geometry";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  addHarmonyMutation,
  createHarmonySwatch,
  existingSwatch,
  harmonyMutation,
  harmonySwatchId,
  newHarmonyMembers,
  planHarmonySave,
  reusesExisting,
  type HarmonySave,
} from "./harmony-model";
import { STEP } from "../../commands/step-names";

const M = defineMessages("app.harmonyTab", {
  base: "Base color",
  baseInvalid: "Type a hex color, such as #E43420.",
  fromDestination: "Use the destination's color",
  rule: "Harmony rule",
  complementary: "Complementary",
  analogous: "Analogous",
  triadic: "Triad",
  splitComplementary: "Split complementary",
  tetradic: "Tetrad",
  monochromatic: "Monochromatic",
  shades: "Shades",
  tints: "Tints",
  colors: "{count, plural, one {# color} other {# colors}}",
  points: "Harmony colors",
  point: "{name}: {hex}, {rgb}, color {n} of {count}",
  opposite: "Opposite",
  pointName: "Color {n}",
  rgb: "R {r} G {g} B {b}",
  newSwatches: "New swatches",
  newCount:
    "{count, plural, =0 {None: all are swatches} one {# RGB color} other {# RGB colors}}",
  add: "{count, plural, one {Add # color} other {Add # colors}}",
  added:
    "Added {count, plural, one {# color} other {# colors}} to the swatches.",
  variations: "Variations",
  tintsShades: "Shades and tints",
  warmCool: "Warm and cool",
  vividMuted: "Vivid and muted",
  variation: "Variation {n}: {hex}",
  preview: "Preview",
  print: "Print",
  outOfGamut:
    "{hex} falls outside the output profile. Check its print equivalent, shown beside it, before saving.",
  copy: "Copy hex",
  copied: "Copied {hex}.",
  noClipboard: "The clipboard is not available here.",
  apply: "Apply",
  ownColours:
    "The colors here are this content's own: mix them on the Color tab.",
  save: "Save harmony…",
  groupName: "Group name",
  saveConfirm: "Save",
  cancel: "Cancel",
  reuseGroup:
    "{name} is already a group. Saving again gives it these {count, plural, one {# color} other {# colors}} and reuses the swatches the document has.",
  reuseSwatches:
    "{reused, plural, one {# of these colors is} other {# of these colors are}} already a swatch. Saving reuses {reused, plural, one {that swatch} other {those swatches}}.",
  reuse: "Reuse existing swatches",
  saved: "Saved {name}: {count, plural, one {# color} other {# colors}}.",
  unchanged: "{name} already holds these colors.",
  emptyName: "Name the group.",
  failed: "{what} was not changed: {reason}",
  applied: "Applied {hex}.",
});

const RULE_LABEL: Record<HarmonyRule, string> = {
  complementary: M.complementary,
  analogous: M.analogous,
  triadic: M.triadic,
  splitComplementary: M.splitComplementary,
  tetradic: M.tetradic,
  monochromatic: M.monochromatic,
  shades: M.shades,
  tints: M.tints,
};

const KIND_LABEL: Record<VariationKind, string> = {
  tintsShades: M.tintsShades,
  warmCool: M.warmCool,
  vividMuted: M.vividMuted,
};

/** The base before the destination has a colour to give. */
const DEFAULT_BASE: Rgb = hsbToRgb({ h: 263, s: 0.74, b: 0.86 });

const hexOf = (c: Rgb) => rgbToHex(c).toUpperCase();

/** A ref that names a colour the engine can preview (not None, not a
 *  gradient). */
const isColourRef = (ref: string | null): ref is string =>
  ref !== null &&
  ref !== "" &&
  ref !== "Swatch/None" &&
  !ref.startsWith("Gradient/");

/** Each colour once, in order (a neutral base's hue rules repeat it). */
function distinct(colours: readonly Rgb[]): Rgb[] {
  const out: Rgb[] = [];
  for (const c of colours) if (!out.some((o) => sameRgb(o, c))) out.push(c);
  return out;
}

interface Gamut {
  out: boolean;
  print: string;
}

/** The engine's reading of each colour: in or out of the output profile,
 *  and how it prints. */
function useGamut(colours: readonly Rgb[]): ReadonlyMap<string, Gamut> {
  const client = useCanvasClient();
  const key = colours.map((c) => rgbToHex(c)).join(" ");
  const [read, setRead] = useState<{
    key: string;
    map: ReadonlyMap<string, Gamut>;
  }>({ key: "", map: new Map() });
  useEffect(() => {
    if (key === "") return;
    let live = true;
    const hexes = key.split(" ");
    void Promise.all(
      hexes.map((hex) => {
        const rgb = hexToRgb(hex) ?? [0, 0, 0];
        return client.colorCompute({ space: "RGB", value: [...rgb] }).then(
          (r) => [hex, { out: r.outOfGamut, print: r.rgbHex }] as const,
          () => [hex, { out: false, print: hex }] as const,
        );
      }),
    ).then((pairs) => {
      if (live) setRead({ key, map: new Map(pairs) });
    });
    return () => {
      live = false;
    };
  }, [client, key]);
  return read.key === key ? read.map : new Map();
}

/** The destination's colour as RGB, read again when it changes. */
function useDestinationColour(ref: string | null): Rgb | null {
  const client = useCanvasClient();
  const [read, setRead] = useState<{ ref: string; rgb: Rgb | null } | null>(
    null,
  );
  useEffect(() => {
    if (!isColourRef(ref)) return;
    let live = true;
    void client.colorPreview(ref).then(
      (p) => {
        if (live) setRead({ ref, rgb: p ? hexToRgb(p.rgbHex) : null });
      },
      () => {
        if (live) setRead({ ref, rgb: null });
      },
    );
    return () => {
      live = false;
    };
  }, [client, ref]);
  return read && read.ref === ref ? read.rgb : null;
}

type SaveStage =
  | { stage: "closed" }
  | { stage: "name"; name: string; error: string | null }
  | { stage: "review"; plan: HarmonySave };

export function HarmonyTab({
  destination,
  ownColours,
  returnFocus,
}: {
  destination: ColorDestination;
  /** The selection's colours are an edit context's own (WP4.10). */
  ownColours: boolean;
  /** Put the focus back on the destination's control. */
  returnFocus: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const fromDestination = useDestinationColour(destination.value);
  const [typed, setTyped] = useState<Rgb | null>(null);
  const base: Rgb = typed ?? fromDestination ?? DEFAULT_BASE;
  const [rule, setRule] = useState<HarmonyRule>("triadic");
  const [kind, setKind] = useState<VariationKind>("tintsShades");
  const points = distinct(harmonyOf(base, rule));
  const [picked, setPicked] = useState<{
    point: number;
    variation: number | null;
  }>({ point: 0, variation: null });
  const point = Math.min(picked.point, points.length - 1);
  const variations = variationsOf(points[point]!, kind, 7);
  const [hover, setHover] = useState<Rgb | null>(null);
  const chosen: Rgb =
    picked.variation !== null && picked.point === point
      ? (variations[picked.variation] ?? points[point]!)
      : points[point]!;
  const shown = hover ?? chosen;
  const gamut = useGamut(distinct([...points, shown]));
  const shownGamut = gamut.get(rgbToHex(shown));

  // Each handle's name: the base, the complement's opposite, or its place.
  const pointName = (i: number) =>
    i === 0
      ? strings.t(M.base)
      : rule === "complementary" && points.length === 2
        ? strings.t(M.opposite)
        : strings.t(M.pointName, { n: i + 1 });
  // The colours Add colors would create, counted before it writes.
  const swatchRows = useCollection<SwatchSummary>("swatches");
  const toAdd = swatchRows ? newHarmonyMembers(points, swatchRows) : null;

  const [save, setSave] = useState<SaveStage>({ stage: "closed" });
  const [status, setStatus] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // The base field: a draft of the hex shown, replaced when the base moves.
  const [draft, setDraft] = useState<{
    of: string;
    text: string;
    error: boolean;
  }>({ of: hexOf(base), text: hexOf(base), error: false });
  if (draft.of !== hexOf(base))
    setDraft({ of: hexOf(base), text: hexOf(base), error: false });
  const commitBase = () => {
    const rgb = hexToRgb(draft.text);
    if (!rgb) {
      setDraft({ ...draft, error: true });
      return;
    }
    if (sameRgb(rgb, base)) return;
    setTyped(rgb);
    setPicked({ point: 0, variation: null });
  };

  const pointsRef = useRef<HTMLDivElement | null>(null);
  const choosePoint = (i: number, focus: boolean) => {
    setPicked({ point: i, variation: null });
    if (focus)
      pointsRef.current
        ?.querySelector<HTMLElement>(`[data-harmony-point="${i}"]`)
        ?.focus();
  };
  const onPointsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = points.length - 1;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? point >= last
          ? 0
          : point + 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? point <= 0
            ? last
            : point - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    choosePoint(next, true);
  };

  const copy = async () => {
    const hex = hexOf(chosen);
    setFailure(null);
    const wrote = await writeClipboard(hex);
    setStatus(wrote ? strings.t(M.copied, { hex }) : strings.t(M.noClipboard));
  };

  const apply = async () => {
    const commit = destination.apply;
    if (ownColours || !commit) return;
    setFailure(null);
    const swatches = await readRows<SwatchSummary>(client, "swatches");
    const found = existingSwatch(swatches, chosen);
    let id = found?.selfId ?? null;
    if (!id) {
      const member = {
        hex: rgbToHex(chosen),
        id: harmonySwatchId(chosen),
        existing: false,
        rgb: chosen,
      };
      const reply = await client.mutate(createHarmonySwatch(member));
      if (reply.kind === "mutationFailed") {
        setFailure(
          strings.t(M.failed, {
            what: hexOf(chosen),
            reason: refusalText(reply.payload.error),
          }),
        );
        return;
      }
      id = member.id;
    }
    commit(id);
    setStatus(strings.t(M.applied, { hex: hexOf(chosen) }));
    returnFocus();
  };

  const add = async () => {
    setFailure(null);
    const swatches = await readRows<SwatchSummary>(client, "swatches");
    const members = newHarmonyMembers(points, swatches);
    const mutation = addHarmonyMutation(members);
    if (!mutation) return;
    const reply = await client.mutate(mutation, {
      label: strings.t(STEP.addColors),
    });
    if (reply.kind === "mutationFailed") {
      setFailure(
        strings.t(M.failed, {
          what: strings.t(M.newSwatches),
          reason: refusalText(reply.payload.error),
        }),
      );
      return;
    }
    setStatus(strings.t(M.added, { count: members.length }));
    returnFocus();
  };

  const write = async (plan: HarmonySave) => {
    const mutation = harmonyMutation(plan);
    setSave({ stage: "closed" });
    if (mutation) {
      const reply = await client.mutate(mutation, {
        label: strings.t(STEP.saveColorGroup),
      });
      if (reply.kind === "mutationFailed") {
        setFailure(
          strings.t(M.failed, {
            what: plan.name,
            reason: refusalText(reply.payload.error),
          }),
        );
        return;
      }
      setStatus(
        strings.t(M.saved, { name: plan.name, count: plan.members.length }),
      );
    } else {
      setStatus(strings.t(M.unchanged, { name: plan.name }));
    }
    returnFocus();
  };

  const submitName = async (name: string) => {
    if (name.trim() === "") {
      setSave({ stage: "name", name, error: strings.t(M.emptyName) });
      return;
    }
    setFailure(null);
    const [swatches, groups] = await Promise.all([
      readRows<SwatchSummary>(client, "swatches"),
      readRows<ColorGroupSummary>(client, "colorGroups"),
    ]);
    const plan = planHarmonySave(name, points, swatches, groups);
    if (reusesExisting(plan)) setSave({ stage: "review", plan });
    else await write(plan);
  };

  // The save form's first control takes the focus when the form opens.
  const formRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (save.stage === "closed") return;
    formRef.current
      ?.querySelector<HTMLElement>("[data-harmony-focus-first]")
      ?.focus();
  }, [save.stage]);

  const applyBlocked = ownColours
    ? strings.t(M.ownColours)
    : destination.blocked;
  return (
    <div className="flex flex-col gap-3" data-harmony-tab="ready">
      <div className="flex items-center gap-2 text-xs">
        <label className="flex flex-1 items-center gap-2">
          <span className="flex-1">{strings.t(M.base)}</span>
          <FieldInput
            data-harmony-base=""
            value={draft.text}
            aria-invalid={draft.error || undefined}
            onChange={(e) => {
              const text = e.target.value;
              setDraft({ ...draft, text, error: false });
              // A full hex moves the harmony as it is typed.
              const rgb = /^\s*#?[0-9a-f]{6}\s*$/i.test(text)
                ? hexToRgb(text)
                : null;
              if (rgb && !sameRgb(rgb, base)) {
                setTyped(rgb);
                setPicked({ point: 0, variation: null });
              }
            }}
            onBlur={commitBase}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitBase();
              }
            }}
            style={fieldStyle}
          />
        </label>
        <span
          aria-hidden
          style={{ ...chipStyle(20), background: rgbToHex(base) }}
        />
      </div>
      {draft.error && (
        <div className="text-xs" role="alert" data-harmony-base-error="">
          {strings.t(M.baseInvalid)}
        </div>
      )}
      {typed !== null && fromDestination !== null && (
        <button
          type="button"
          data-action="harmony-from-destination"
          onClick={() => {
            setTyped(null);
            setPicked({ point: 0, variation: null });
          }}
          style={linkStyle}
        >
          {strings.t(M.fromDestination)}
        </button>
      )}
      <label className="flex items-center gap-2 text-xs">
        <span className="flex-1">{strings.t(M.rule)}</span>
        <FieldSelect
          data-harmony-rule=""
          value={rule}
          onChange={(e) => {
            setRule(e.target.value as HarmonyRule);
            setPicked({ point: 0, variation: null });
          }}
          style={fieldStyle}
        >
          {HARMONY_RULES.map((r) => (
            <option key={r} value={r}>
              {strings.t(RULE_LABEL[r])}
            </option>
          ))}
        </FieldSelect>
      </label>
      <div className="flex items-start gap-3">
        <HueRing colours={points} selected={point} />
        <div className="flex flex-1 flex-col gap-1">
          <div className="text-xs" data-harmony-count={points.length}>
            {strings.t(M.colors, { count: points.length })}
          </div>
          <div
            ref={pointsRef}
            role="radiogroup"
            aria-label={strings.t(M.points)}
            data-harmony-points=""
            onKeyDown={onPointsKey}
            className="flex flex-col gap-1"
          >
            {points.map((c, i) => {
              const hex = hexOf(c);
              const checked = i === point;
              const name = pointName(i);
              const rgb = strings.t(M.rgb, { r: c[0], g: c[1], b: c[2] });
              return (
                <div
                  key={`${i}-${hex}`}
                  role="radio"
                  aria-checked={checked}
                  aria-label={strings.t(M.point, {
                    name,
                    hex,
                    rgb,
                    n: i + 1,
                    count: points.length,
                  })}
                  tabIndex={checked ? 0 : -1}
                  data-harmony-point={i}
                  data-harmony-hex={hex}
                  data-selected={checked ? "true" : undefined}
                  onClick={() => choosePoint(i, true)}
                  onMouseEnter={() => setHover(c)}
                  onMouseLeave={() => setHover(null)}
                  style={{
                    ...pointRow,
                    background: checked ? "var(--pg-selected-ref)" : undefined,
                    color: checked ? "var(--pg-selected-ref-fg)" : undefined,
                  }}
                >
                  <span
                    aria-hidden
                    style={{ ...chipStyle(16), background: rgbToHex(c) }}
                  />
                  <span data-harmony-point-name="" style={pointNameStyle}>
                    {name}
                  </span>
                  <span className="pg-value">{hex}</span>
                  <span
                    className="pg-value"
                    data-harmony-rgb=""
                    style={checked ? undefined : muted}
                  >
                    {rgb}
                  </span>
                  {gamut.get(rgbToHex(c))?.out && (
                    <span
                      data-harmony-gamut="out"
                      style={{ color: "var(--status-review)" }}
                    >
                      <Icon name="ui-warn" size={12} />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-1" data-harmony-variations="">
        <label className="flex items-center gap-2 text-xs">
          <span className="flex-1">{strings.t(M.variations)}</span>
          <FieldSelect
            data-harmony-variation-kind=""
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as VariationKind);
              setPicked({ point, variation: null });
            }}
            style={fieldStyle}
          >
            {VARIATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {strings.t(KIND_LABEL[k])}
              </option>
            ))}
          </FieldSelect>
        </label>
        <div className="flex items-center gap-1">
          {variations.map((v, j) => {
            const hex = hexOf(v);
            const pressed = picked.variation === j && picked.point === point;
            return (
              <button
                key={`${j}-${hex}`}
                type="button"
                aria-pressed={pressed}
                aria-label={strings.t(M.variation, { n: j + 1, hex })}
                title={hex}
                data-harmony-variation={j}
                onClick={() => setPicked({ point, variation: j })}
                onMouseEnter={() => setHover(v)}
                onMouseLeave={() => setHover(null)}
                style={{
                  ...chipStyle(18),
                  padding: 0,
                  background: rgbToHex(v),
                  outline: pressed ? "2px solid var(--pg-focus)" : undefined,
                  outlineOffset: 1,
                }}
              />
            );
          })}
        </div>
      </div>
      <div
        className="flex items-center gap-2 text-xs"
        data-harmony-preview={hexOf(shown)}
      >
        <span style={muted}>{strings.t(M.preview)}</span>
        <span
          aria-hidden
          style={{ ...chipStyle(24), background: rgbToHex(shown) }}
        />
        <span className="pg-value">{hexOf(shown)}</span>
        {shownGamut?.out && (
          <>
            <span style={muted}>{strings.t(M.print)}</span>
            <span
              aria-hidden
              data-harmony-print={shownGamut.print}
              style={{ ...chipStyle(24), background: shownGamut.print }}
            />
          </>
        )}
      </div>
      {shownGamut?.out && (
        <div
          className="text-xs"
          role="note"
          data-harmony-gamut-note=""
          style={{ color: "var(--status-review)" }}
        >
          {strings.t(M.outOfGamut, { hex: hexOf(shown) })}
        </div>
      )}
      <div
        className="flex items-center gap-2 text-xs"
        data-harmony-new-count={toAdd?.length ?? undefined}
      >
        <span className="flex-1">{strings.t(M.newSwatches)}</span>
        <span className="pg-value" data-harmony-new="">
          {toAdd ? strings.t(M.newCount, { count: toAdd.length }) : ""}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-action="harmony-add"
          disabled={!toAdd || toAdd.length === 0}
          onClick={() => void add()}
          style={buttonStyle}
        >
          {strings.t(M.add, { count: toAdd?.length ?? 0 })}
        </button>
        <button
          type="button"
          data-action="harmony-copy"
          onClick={() => void copy()}
          style={buttonStyle}
        >
          {strings.t(M.copy)}
        </button>
        <button
          type="button"
          data-action="harmony-apply"
          disabled={applyBlocked !== null || destination.apply === null}
          title={applyBlocked ?? undefined}
          onClick={() => void apply()}
          style={buttonStyle}
        >
          {strings.t(M.apply)}
        </button>
        <button
          type="button"
          data-action="harmony-save"
          aria-expanded={save.stage !== "closed"}
          onClick={() => setSave({ stage: "name", name: "", error: null })}
          style={buttonStyle}
        >
          {strings.t(M.save)}
        </button>
      </div>
      {save.stage === "name" && (
        <div
          ref={formRef}
          role="group"
          aria-label={strings.t(M.save)}
          data-harmony-save-form=""
          className="flex flex-col gap-2"
        >
          <label className="flex items-center gap-2 text-xs">
            <span className="flex-1">{strings.t(M.groupName)}</span>
            <FieldInput
              data-harmony-save-name=""
              data-harmony-focus-first=""
              value={save.name}
              onChange={(e) =>
                setSave({ stage: "name", name: e.target.value, error: null })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitName(save.name);
                }
              }}
              style={fieldStyle}
            />
          </label>
          {save.error && (
            <div className="text-xs" role="alert">
              {save.error}
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              data-action="harmony-save-confirm"
              onClick={() => void submitName(save.name)}
              style={primaryStyle}
            >
              {strings.t(M.saveConfirm)}
            </button>
            <button
              type="button"
              data-action="harmony-save-cancel"
              onClick={() => setSave({ stage: "closed" })}
              style={buttonStyle}
            >
              {strings.t(M.cancel)}
            </button>
          </div>
        </div>
      )}
      {save.stage === "review" && (
        <div
          ref={formRef}
          role="group"
          aria-label={strings.t(M.save)}
          data-harmony-review={save.plan.group ? "group" : "swatches"}
          className="flex flex-col gap-2 text-xs"
        >
          <div>
            {save.plan.group
              ? strings.t(M.reuseGroup, {
                  name: save.plan.group.name,
                  count: save.plan.members.length,
                })
              : strings.t(M.reuseSwatches, {
                  reused: save.plan.members.filter((m) => m.existing).length,
                })}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              data-action="harmony-reuse"
              data-harmony-focus-first=""
              onClick={() => void write(save.plan)}
              style={primaryStyle}
            >
              {strings.t(M.reuse)}
            </button>
            <button
              type="button"
              data-action="harmony-save-cancel"
              onClick={() => setSave({ stage: "closed" })}
              style={buttonStyle}
            >
              {strings.t(M.cancel)}
            </button>
          </div>
        </div>
      )}
      <StatusLine attr="data-harmony-status">{status}</StatusLine>
      <Refusal text={failure} attr="data-harmony-error" />
    </div>
  );
}

/** The harmony's hues on a wheel: geometry to read, not a control. */
function HueRing({
  colours,
  selected,
}: {
  colours: readonly Rgb[];
  selected: number;
}) {
  const size = 72;
  const r = size / 2;
  return (
    <div
      aria-hidden
      data-harmony-ring=""
      style={{
        position: "relative",
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        background: RING,
      }}
    >
      {colours.map((c, i) => {
        const { h, s } = rgbToHsb(c);
        const a = ((h - 90) * Math.PI) / 180;
        const d = (r - 6) * Math.max(0.2, s);
        const dot = i === selected ? 12 : 8;
        return (
          <span
            key={i}
            style={{
              position: "absolute",
              left: r + d * Math.cos(a) - dot / 2,
              top: r + d * Math.sin(a) - dot / 2,
              width: dot,
              height: dot,
              borderRadius: "50%",
              background: rgbToHex(c),
              border: "2px solid var(--pg-panel)",
              boxShadow: "var(--shadow-contact)",
            }}
          />
        );
      })}
    </div>
  );
}

async function readRows<T>(
  client: CanvasClient,
  name: "swatches" | "colorGroups",
): Promise<readonly T[]> {
  return (await client.collection(name).catch(() => [])) as readonly T[];
}

/** Write `text` to the clipboard; whether it landed. */
async function writeClipboard(text: string): Promise<boolean> {
  const clipboard =
    typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (!clipboard?.writeText) return false;
  return clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

// The hue ring is a colour picture, not chrome: its colours are literal.
const RING =
  "conic-gradient(from 0deg, hsl(0,90%,55%), hsl(60,90%,55%), hsl(120,90%,55%), hsl(180,90%,55%), hsl(240,90%,55%), hsl(300,90%,55%), hsl(360,90%,55%))";

const muted: CSSProperties = { color: "var(--pg-text-secondary)" };

const chipStyle = (size: number): CSSProperties => ({
  display: "inline-block",
  width: size,
  height: size,
  borderRadius: 3,
  border: "1px solid var(--pg-field-outline)",
  flexShrink: 0,
});

const fieldStyle: CSSProperties = {
  height: 26,
  minWidth: 0,
  width: 120,
  padding: "0 6px",
  borderRadius: "var(--density-field-radius, 4px)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
};

const pointNameStyle: CSSProperties = { minWidth: 64 };

const pointRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  height: 24,
  padding: "0 6px",
  borderRadius: 4,
  fontSize: 12,
  cursor: "pointer",
};

const buttonStyle: CSSProperties = {
  height: 28,
  padding: "0 10px",
  borderRadius: "var(--density-field-radius, 4px)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: "1px solid var(--pg-focus)",
  background: "var(--pg-focus)",
  color: "var(--pg-selected-ref-fg)",
};

const linkStyle: CSSProperties = {
  alignSelf: "flex-start",
  border: "none",
  background: "none",
  padding: 0,
  color: "var(--pg-link)",
  fontSize: 12,
  cursor: "pointer",
};
