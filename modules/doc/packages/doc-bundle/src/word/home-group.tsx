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

// Word's Home group in the host's control bar (doc ADR 608, editor ADR
// 298): the paragraph style box (the document's own styles first), font,
// size, B/I/U/strike/sub/sup, text colour, bullets and numbering, the
// indents, alignment and line spacing — every control reading the
// selection's effective format from the word store and writing through the
// same commands the shortcuts run. Amendment 1 (engine ADR 1018): the
// Styles menu (Update to Match, Modify…, New Style, Apply Styles), highlight,
// double underline, hidden text, shading, borders, the multilevel list
// presets with Restart / Continue Numbering, Show ¶ (hidden text) and Clear
// paragraph formatting. Amendment 2 (Direct Layout 09.60): the strip is one
// group per subject, so a short bar moves the least used into More instead
// of running past its end. In an application of Word files (doc ADR 633) the
// strip has nothing its file does not keep (highlight, hidden text, double
// underline), and the style actions are in the Format menu alone.

import type { ControlBarGroupProps } from "@paged-media/plugin-api";
import {
  AlignGlyph,
  BarJoined,
  BarToggle,
  keepFieldKeys,
  FieldSelect,
} from "@paged-media/panel-kit";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { formatUpTo, t, useStrings } from "@paged-media/strings";
import { useEffect, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";

import { WORD } from "../messages.js";
import { textColors, type ColorChoice } from "./colors.js";
import type { WordCommandName } from "./commands.js";
import {
  alignmentOf,
  isBold,
  isItalic,
  leadingFor,
  lineSpacingOf,
  styleBoxOrder,
  styleLabel,
  WORD_SIZES,
  type Read,
} from "./format.js";
import type { WordSnapshot, WordStore } from "./word-state.js";

export interface HomeGroupActions {
  run(name: WordCommandName): void;
  applyParagraphStyle(styleId: string): void;
  setFontFamily(family: string): void;
  setFontSize(size: number): void;
  setTextColor(swatchId: string): void;
  setHighlight(swatchId: string): void;
  setShading(swatchId: string): void;
}

/** The Styles menu's entries, by command. */
const STYLE_ACTIONS = [
  "styleUpdate",
  "styleModify",
  "styleNew",
  "applyStyles",
] as const satisfies readonly WordCommandName[];

const NO_SWATCH = "Swatch/None";

const MIXED = "__mixed__";

/** What every group of the strip reads: the selection's effective format,
 *  from the word store. */
function useFormat(store: WordStore) {
  const strings = useStrings();
  const snap = useLive(store, subscribeOf).get();
  return { strings, snap, f: snap.format, off: !snap.hasSelection };
}

/** The swatches as options, less None. */
const swatchOptions = (swatches: WordSnapshot["swatches"]) =>
  swatches
    .filter((s) => s.selfId !== NO_SWATCH)
    .map((s) => (
      <option key={s.selfId} value={s.selfId}>
        {s.name.replace(/^\$ID\//, "")}
      </option>
    ));

const choice = ({ id, name }: ColorChoice) => (
  <option key={id} value={id}>
    {name}
  </option>
);

/** The families every Word has and the editor has a face for (engine ADR
 *  1585), which a document can change to before it uses them. */
const WORD_FONTS = ["Arial", "Calibri", "Calibri Light"];

export interface HomeGroup {
  /** The last part of the group's contribution id. */
  key: string;
  title: string;
  /** Higher stays on the bar longer (a short bar moves whole groups into
   *  More). */
  priority: number;
  Group(props: ControlBarGroupProps): ReactNode;
}

/** The strip's groups, in the order of Word's Home tab: the brief's
 *  (Direct Layout 09.60), with what else Word's tab has beside them. */
export function makeHomeGroups(
  store: WordStore,
  actions: HomeGroupActions,
  application = false,
): HomeGroup[] {
  function Style(_props: ControlBarGroupProps) {
    const { strings, snap, f, off } = useFormat(store);
    const style = f.appliedParagraphStyle as Read<string>;
    const styles = styleBoxOrder(snap.styles);
    const knownStyle = styles.some((s) => s.selfId === style);
    const styleBox = useRef<HTMLSelectElement>(null);
    // Apply Styles: the command asks for the style box's focus.
    useEffect(() => {
      if (snap.focusStyleBox > 0) styleBox.current?.focus();
    }, [snap.focusStyleBox]);
    return (
      <span data-word-home="style" style={row}>
        <FieldSelect
          ref={styleBox}
          data-word-style
          aria-label={strings.t(WORD.paragraphStyle)}
          title={strings.t(WORD.paragraphStyle)}
          disabled={off}
          value={typeof style === "string" && style !== "mixed" ? style : MIXED}
          onChange={(e) => {
            if (e.target.value !== MIXED)
              actions.applyParagraphStyle(e.target.value);
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 148 }}
        >
          {(typeof style !== "string" || style === "mixed") && (
            <option value={MIXED} disabled>
              {style === "mixed"
                ? strings.t(WORD.mixed)
                : strings.t(WORD.paragraphStyle)}
            </option>
          )}
          {styles.map((s) => (
            <option key={s.selfId} value={s.selfId}>
              {styleLabel(s)}
            </option>
          ))}
          {typeof style === "string" && style !== "mixed" && !knownStyle && (
            <option value={style}>{style.replace(/^.*\//, "")}</option>
          )}
        </FieldSelect>
        {!application && (
          <FieldSelect
            data-word-styles-menu
            aria-label={strings.t(WORD.stylesMenu)}
            title={strings.t(WORD.stylesMenu)}
            disabled={off}
            value=""
            onChange={(e) => {
              const name = e.target.value as WordCommandName;
              if (name) actions.run(name);
            }}
            onKeyDown={keepFieldKeys}
            className="pg-select"
            style={{ flexShrink: 0, width: 28 }}
          >
            <option value="">⋯</option>
            {STYLE_ACTIONS.map((name) => (
              <option key={name} value={name}>
                {strings.t(WORD[name])}
              </option>
            ))}
          </FieldSelect>
        )}
      </span>
    );
  }

  function Font(_props: ControlBarGroupProps) {
    const { strings, snap, f, off } = useFormat(store);
    const family = f.characterFontFamily as Read<string>;
    const size = f.characterFontSize as Read<number>;
    const sizes =
      typeof size === "number" && !WORD_SIZES.includes(size)
        ? [...WORD_SIZES, size].sort((a, b) => a - b)
        : WORD_SIZES;
    const fonts = application
      ? [...new Set([...snap.fonts, ...WORD_FONTS])].sort((a, b) =>
          a.localeCompare(b),
        )
      : snap.fonts;
    return (
      <span data-word-home="font" style={row}>
        <FieldSelect
          data-word-font
          aria-label={strings.t(WORD.fontFamily)}
          title={strings.t(WORD.fontFamily)}
          disabled={off}
          value={
            typeof family === "string" && family !== "mixed" ? family : MIXED
          }
          onChange={(e) => {
            if (e.target.value !== MIXED) actions.setFontFamily(e.target.value);
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 128 }}
        >
          {(typeof family !== "string" || family === "mixed") && (
            <option value={MIXED} disabled>
              {family === "mixed"
                ? strings.t(WORD.mixed)
                : strings.t(WORD.fontFamily)}
            </option>
          )}
          {typeof family === "string" &&
            family !== "mixed" &&
            !fonts.includes(family) && <option value={family}>{family}</option>}
          {fonts.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </FieldSelect>
        <FieldSelect
          data-word-size
          aria-label={strings.t(WORD.fontSize)}
          title={strings.t(WORD.fontSize)}
          disabled={off}
          value={typeof size === "number" ? String(size) : MIXED}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) actions.setFontSize(n);
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 58 }}
        >
          {typeof size !== "number" && (
            <option value={MIXED} disabled>
              —
            </option>
          )}
          {sizes.map((n) => (
            <option key={n} value={String(n)}>
              {n}
            </option>
          ))}
        </FieldSelect>
      </span>
    );
  }

  function Emphasis(_props: ControlBarGroupProps) {
    const { strings, f, off } = useFormat(store);
    const fontStyle = f.characterFontStyle as Read<string>;
    return (
      <span data-word-home="emphasis" style={row}>
        <BarJoined label={strings.t(WORD.emphasis)}>
          <Toggle
            id="bold"
            label={strings.t(WORD.bold)}
            on={isBold(fontStyle)}
            off={off}
            run={actions.run}
          >
            <b>B</b>
          </Toggle>
          <Toggle
            id="italic"
            label={strings.t(WORD.italic)}
            on={isItalic(fontStyle)}
            off={off}
            run={actions.run}
          >
            <i style={{ fontFamily: "serif" }}>I</i>
          </Toggle>
          <Toggle
            id="underline"
            label={strings.t(WORD.underline)}
            on={f.characterUnderline === true}
            off={off}
            run={actions.run}
          >
            <u>U</u>
          </Toggle>
          <Toggle
            id="strikethrough"
            label={strings.t(WORD.strikethrough)}
            on={f.characterStrikethru === true}
            off={off}
            run={actions.run}
          >
            <s>S</s>
          </Toggle>
        </BarJoined>
        {application && <TextColor />}
      </span>
    );
  }

  function Lists(_props: ControlBarGroupProps) {
    const { strings, f, off } = useFormat(store);
    const list = f.paragraphListType as Read<string>;
    return (
      <span data-word-home="lists" style={row}>
        <BarJoined label={strings.t(WORD.lists)}>
          <Toggle
            id="bullets"
            label={strings.t(WORD.bullets)}
            on={list === "BulletList"}
            off={off}
            run={actions.run}
          >
            <span>•≡</span>
          </Toggle>
          <Toggle
            id="numbering"
            label={strings.t(WORD.numbering)}
            on={list === "NumberedList"}
            off={off}
            run={actions.run}
          >
            <span>1≡</span>
          </Toggle>
        </BarJoined>
        {/* In an application the Format menu has the kinds of list. */}
        {!application && (
          <FieldSelect
            data-word-multilevel
            aria-label={strings.t(WORD.multilevelList)}
            title={strings.t(WORD.multilevelList)}
            disabled={off}
            value=""
            onChange={(e) => {
              const name = e.target.value as WordCommandName;
              if (name) actions.run(name);
            }}
            onKeyDown={keepFieldKeys}
            className="pg-select"
            style={{ flexShrink: 0, width: 28 }}
          >
            <option value="">▾</option>
            <option value="listOutline">1. a. i.</option>
            <option value="listLegal">1. 1.1. 1.1.1.</option>
            <option value="listBullets">• ◦ ▪</option>
            <option value="restartNumbering">
              {strings.t(WORD.restartNumbering)}
            </option>
            <option value="continueNumbering">
              {strings.t(WORD.continueNumbering)}
            </option>
          </FieldSelect>
        )}
        <BarJoined label={strings.t(WORD.indents)}>
          <Toggle
            id="decreaseIndent"
            label={strings.t(WORD.decreaseIndent)}
            on={false}
            off={off}
            run={actions.run}
          >
            <span>⇤</span>
          </Toggle>
          <Toggle
            id="increaseIndent"
            label={strings.t(WORD.increaseIndent)}
            on={false}
            off={off}
            run={actions.run}
          >
            <span>⇥</span>
          </Toggle>
        </BarJoined>
      </span>
    );
  }

  function Paragraph(_props: ControlBarGroupProps) {
    const { strings, f, off } = useFormat(store);
    const size = f.characterFontSize as Read<number>;
    const align = alignmentOf(f.paragraphJustification as Read<string>);
    const leading = f.characterLeading as Read<number>;
    const spacing = lineSpacingOf(leading, size);
    // Another multiple than the three (a new document has Word's 1.08).
    const multiple =
      spacing === null &&
      typeof leading === "number" &&
      typeof size === "number"
        ? leading / leadingFor(size, 1)
        : null;
    return (
      <span data-word-home="paragraph" style={row}>
        <BarJoined label={strings.t(WORD.alignment)}>
          <Toggle
            id="alignLeft"
            label={strings.t(WORD.alignLeft)}
            on={align === "left"}
            off={off}
            run={actions.run}
          >
            <AlignGlyph justify="flex-start" />
          </Toggle>
          <Toggle
            id="alignCenter"
            label={strings.t(WORD.center)}
            on={align === "center"}
            off={off}
            run={actions.run}
          >
            <AlignGlyph justify="center" />
          </Toggle>
          <Toggle
            id="alignRight"
            label={strings.t(WORD.alignRight)}
            on={align === "right"}
            off={off}
            run={actions.run}
          >
            <AlignGlyph justify="flex-end" />
          </Toggle>
          <Toggle
            id="justify"
            label={strings.t(WORD.justify)}
            on={align === "justify"}
            off={off}
            run={actions.run}
          >
            <AlignGlyph lines={["100%", "100%", "60%"]} justify="flex-start" />
          </Toggle>
        </BarJoined>
        <FieldSelect
          data-word-spacing
          aria-label={strings.t(WORD.lineSpacing)}
          title={strings.t(WORD.lineSpacing)}
          disabled={off}
          value={spacing === null ? MIXED : String(spacing)}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "1") actions.run("lineSpacing1");
            else if (v === "1.5") actions.run("lineSpacing15");
            else if (v === "2") actions.run("lineSpacing2");
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 82 }}
        >
          {spacing === null && (
            <option value={MIXED} disabled>
              {multiple === null
                ? "—"
                : formatUpTo(multiple, 1, strings.locale)}
            </option>
          )}
          <option value="1">{strings.t(WORD.single)}</option>
          <option value="1.5">{strings.t(WORD.oneAndHalf)}</option>
          <option value="2">{strings.t(WORD.double)}</option>
        </FieldSelect>
      </span>
    );
  }

  function Show(_props: ControlBarGroupProps) {
    const { strings, snap } = useFormat(store);
    return (
      <span data-word-home="show" style={row}>
        <Toggle
          alone
          id="showHidden"
          label={strings.t(WORD.showHidden)}
          on={snap.showHidden}
          off={false}
          run={actions.run}
        >
          <span>¶</span>
        </Toggle>
      </span>
    );
  }

  function TextColor() {
    const { strings, snap, f, off } = useFormat(store);
    const color = f.characterFillColor as Read<string>;
    const colors = application ? textColors(snap.swatches) : null;
    return (
      <FieldSelect
        data-word-color
        aria-label={strings.t(WORD.textColor)}
        title={strings.t(WORD.textColor)}
        disabled={off || snap.swatches.length === 0}
        value={typeof color === "string" && color !== "mixed" ? color : MIXED}
        onChange={(e) => {
          if (e.target.value !== MIXED) actions.setTextColor(e.target.value);
        }}
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ flexShrink: 0, width: 92 }}
      >
        {(typeof color !== "string" || color === "mixed") && (
          <option value={MIXED} disabled>
            {strings.t(WORD.textColor)}
          </option>
        )}
        {colors ? (
          <>
            <optgroup label={strings.t(WORD.standardColors)}>
              {colors.standard.map(choice)}
            </optgroup>
            <optgroup label={strings.t(WORD.documentColors)}>
              {colors.own.map(choice)}
            </optgroup>
          </>
        ) : (
          snap.swatches.map((s) => (
            <option key={s.selfId} value={s.selfId}>
              {s.name.replace(/^\$ID\//, "")}
            </option>
          ))
        )}
      </FieldSelect>
    );
  }

  function Color(_props: ControlBarGroupProps) {
    const { strings, snap, f, off } = useFormat(store);
    const highlight = f.characterHighlightColor as Read<string>;
    const highlighted =
      typeof highlight === "string" &&
      highlight !== "" &&
      highlight !== "mixed" &&
      highlight !== NO_SWATCH;
    return (
      <span data-word-home="color" style={row}>
        <TextColor />
        <Toggle
          alone
          id="highlight"
          label={strings.t(WORD.highlight)}
          on={highlighted}
          off={off}
          run={actions.run}
        >
          <span
            style={{ background: "#fde047", color: "#000", padding: "0 2px" }}
          >
            ab
          </span>
        </Toggle>
        <FieldSelect
          data-word-highlight
          aria-label={strings.t(WORD.highlightColor)}
          title={strings.t(WORD.highlightColor)}
          disabled={off}
          value=""
          onChange={(e) => {
            if (e.target.value) actions.setHighlight(e.target.value);
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 28 }}
        >
          <option value="">▾</option>
          <option value={NO_SWATCH}>{strings.t(WORD.noColor)}</option>
          {swatchOptions(snap.swatches)}
        </FieldSelect>
      </span>
    );
  }

  function Character(_props: ControlBarGroupProps) {
    const { strings, f, off } = useFormat(store);
    return (
      <span data-word-home="character" style={row}>
        <BarJoined label={strings.t(WORD.character)}>
          {!application && (
            <Toggle
              id="doubleUnderline"
              label={strings.t(WORD.doubleUnderline)}
              on={f.characterUnderlineType === "double"}
              off={off}
              run={actions.run}
            >
              <span style={{ textDecoration: "underline double" }}>D</span>
            </Toggle>
          )}
          <Toggle
            id="subscript"
            label={strings.t(WORD.subscript)}
            on={f.characterPosition === "Subscript"}
            off={off}
            run={actions.run}
          >
            <span>
              x<sub>2</sub>
            </span>
          </Toggle>
          <Toggle
            id="superscript"
            label={strings.t(WORD.superscript)}
            on={f.characterPosition === "Superscript"}
            off={off}
            run={actions.run}
          >
            <span>
              x<sup>2</sup>
            </span>
          </Toggle>
          {!application && (
            <Toggle
              id="hidden"
              label={strings.t(WORD.hidden)}
              on={f.characterHidden === true}
              off={off}
              run={actions.run}
            >
              <span style={{ textDecoration: "underline dotted" }}>ab</span>
            </Toggle>
          )}
        </BarJoined>
      </span>
    );
  }

  function Borders(_props: ControlBarGroupProps) {
    const { strings, snap, f, off } = useFormat(store);
    const border =
      f.paragraphBorderOn === true
        ? "box"
        : (f.paragraphRuleBelow as { on?: unknown } | null)?.on === true
          ? "bottom"
          : "none";
    return (
      <span data-word-home="borders" style={row}>
        <Toggle
          alone
          id="shading"
          label={strings.t(WORD.shading)}
          on={f.paragraphShadingOn === true}
          off={off}
          run={actions.run}
        >
          <span aria-hidden style={{ fontSize: "var(--dock-text, 14px)" }}>
            ◧
          </span>
        </Toggle>
        <FieldSelect
          data-word-shading
          aria-label={strings.t(WORD.shadingColor)}
          title={strings.t(WORD.shadingColor)}
          disabled={off}
          value=""
          onChange={(e) => {
            if (e.target.value) actions.setShading(e.target.value);
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 28 }}
        >
          <option value="">▾</option>
          {swatchOptions(snap.swatches)}
        </FieldSelect>
        <FieldSelect
          data-word-borders
          aria-label={strings.t(WORD.borders)}
          title={strings.t(WORD.borders)}
          disabled={off}
          value={border}
          onChange={(e) => {
            const v = e.target.value;
            actions.run(
              v === "box"
                ? "borderBox"
                : v === "bottom"
                  ? "borderBottom"
                  : "borderNone",
            );
          }}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 92 }}
        >
          <option value="none">{strings.t(WORD.borderNone)}</option>
          <option value="bottom">{strings.t(WORD.borderBottom)}</option>
          <option value="box">{strings.t(WORD.borderBox)}</option>
        </FieldSelect>
        <Toggle
          alone
          id="clearParagraph"
          label={strings.t(WORD.clearParagraph)}
          on={false}
          off={off}
          run={actions.run}
        >
          <span>¶̸</span>
        </Toggle>
      </span>
    );
  }

  return [
    { key: "style", title: t(WORD.style), priority: 90, Group: Style },
    { key: "font", title: t(WORD.fontFamily), priority: 85, Group: Font },
    { key: "emphasis", title: t(WORD.emphasis), priority: 80, Group: Emphasis },
    { key: "lists", title: t(WORD.lists), priority: 70, Group: Lists },
    {
      key: "paragraph",
      title: t(WORD.paragraph),
      priority: 75,
      Group: Paragraph,
    },
    ...(application
      ? []
      : [
          { key: "show", title: t(WORD.show), priority: 60, Group: Show },
          { key: "color", title: t(WORD.color), priority: 50, Group: Color },
        ]),
    {
      key: "character",
      title: t(WORD.character),
      priority: 45,
      Group: Character,
    },
    {
      key: "borders",
      title: t(WORD.shadingAndBorders),
      priority: 40,
      Group: Borders,
    },
  ];
}

/** A button of a strip, which runs its command. */
function Toggle({
  id,
  off,
  run,
  ...rest
}: {
  id: WordCommandName;
  label: string;
  on: boolean;
  off: boolean;
  run: (name: WordCommandName) => void;
  alone?: boolean;
  children: ReactNode;
}) {
  return (
    <BarToggle
      {...rest}
      data-word-button={id}
      off={off}
      onClick={() => run(id)}
    />
  );
}

const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexShrink: 0,
};
