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

// The text bar (studies 09.16–09.19, 09.75): a caret or a text range, in a
// story or a table cell. Its groups, in their order:
//
//   Paragraph style   the paragraph's style (and, while an "Edit style…"
//                     review is open, its shared style preview, 09.20)
//   Next text         at a caret: the style the typed text takes (09.16)
//   Font              family and face; a missing family named, with the
//                     face that stands in and Review uses (09.19)
//   Size and leading  each with Local and its reset; the leading's
//                     baseline bracket while it is focused (09.17)
//   Tracking and kerning
//   Alignment
//   Character style   over a range (at a caret it is Next text)
//   Ink               the text's fill: chip, swatch and value
//   OpenType          Ligatures; Fractions and Ordinals offered in More,
//                     search and Customize
//
// Every group but OpenType's offered controls carries ↗ to the panel that
// has it in full. On a narrow bar the groups give way whole, in their
// priority (09.75); a group shrunk to its label reads its values and any
// local override ("112 / 106 pt · Local Leading").

import { useObjectProperty } from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import { JustificationButtons } from "../../cockpit/control-bar";
import {
  featureTags,
  OPENTYPE_FEATURES,
  withFeature,
} from "../../panels/type/opentype-features";
import { FontFace, FontFamily } from "./font";
import { Ink } from "./ink";
import {
  caretOnly,
  rangeOnly,
  TEXT_CONTEXTS,
  textBar,
  type TextBarContribution,
} from "./kit";
import { LeadingField } from "./leading";
import { TEXT } from "./messages";
import { PICK } from "./picker-messages";
import { CharacterStyle, NextText, ParagraphStyle } from "./styles";

/** One OpenType feature of the selected text, on or off (07.05, 07.06):
 *  its tag in the runs' `characterOtfFeatures`, the other tags kept, as
 *  the Character panel's chips write it. One commit, one undo step. */
function OpenTypeFeature({ tag }: { tag: "frac" | "ordn" }) {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "characterOtfFeatures",
    scope: "content",
  });
  const feature = OPENTYPE_FEATURES.find((f) => f.tag === tag)!;
  const s = field.state;
  const mixed = s.state === "mixed";
  const tags = featureTags(s.state === "value" ? s.value : null);
  const on = !mixed && tags.has(tag);
  const commit = field.commit;
  return (
    <button
      type="button"
      data-control-field={`otf-${tag}`}
      aria-pressed={mixed ? "mixed" : on}
      title={feature.example}
      disabled={!commit}
      onClick={() => void commit?.(withFeature(tags, tag, !on))}
      style={{
        ...buttonStyle,
        background: on ? "var(--pg-selected-ref)" : "transparent",
        color: on ? "var(--pg-link)" : "var(--pg-fg)",
      }}
    >
      <span aria-hidden="true" style={{ fontFamily: "var(--font-mono)" }}>
        {tag === "frac" ? "½" : "1ˢᵗ"}
      </span>{" "}
      {strings.t(
        mixed ? TEXT.featureMixed : on ? TEXT.featureOn : TEXT.featureOff,
      )}
    </button>
  );
}
function Fractions() {
  return <OpenTypeFeature tag="frac" />;
}
function Ordinals() {
  return <OpenTypeFeature tag="ordn" />;
}

export function rangeContribution(): TextBarContribution {
  const { g, c } = textBar();
  const leading = c("leading", "sizeLeading", t(TEXT.leading), TEXT_CONTEXTS, {
    type: "number",
    unitPolicy: "points",
    property: "characterLeading",
  });
  const Leading = (p: {
    context: string;
    placement: "bar" | "more";
    compact: boolean;
  }) => (
    <LeadingField
      control={leading}
      context={p.context}
      placement={p.placement}
    />
  );
  return {
    groups: [
      g("paragraphStyle", t(PICK.paragraphStyle), TEXT_CONTEXTS, 10, {
        priority: 90,
        collapse: "never",
        detail: { panel: "paged.paragraph-styles" },
      }),
      g("nextText", t(PICK.nextText), [BAR_CONTEXT.caret], 15, {
        priority: 75,
        detail: { panel: "paged.character-styles" },
      }),
      g("font", t(TEXT.fontGroup), TEXT_CONTEXTS, 20, {
        priority: 80,
        detail: { panel: "paged.character" },
      }),
      g("sizeLeading", t(TEXT.sizeLeading), TEXT_CONTEXTS, 30, {
        priority: 85,
        collapse: "label",
        detail: { panel: "paged.character" },
      }),
      g("trackingKerning", t(TEXT.trackingKerning), TEXT_CONTEXTS, 40, {
        priority: 60,
        compact: { hides: ["paged.layout.kerning"] },
        detail: { panel: "paged.character" },
      }),
      g("alignment", t(TEXT.alignment), TEXT_CONTEXTS, 50, {
        priority: 70,
        collapse: "label",
        detail: { panel: "paged.paragraph" },
      }),
      g("characterStyle", t(PICK.characterStyle), TEXT_CONTEXTS, 60, {
        priority: 45,
        detail: { panel: "paged.character-styles" },
      }),
      g("textFill", t(TEXT.ink), TEXT_CONTEXTS, 70, {
        priority: 40,
        detail: { panel: "paged.swatches" },
      }),
      g("openType", t(TEXT.openType), TEXT_CONTEXTS, 80, {
        priority: 30,
        detail: { panel: "paged.character", section: "OpenType" },
      }),
    ],
    controls: [
      c(
        "paragraphStyle",
        "paragraphStyle",
        t(PICK.paragraphStyle),
        TEXT_CONTEXTS,
        {
          type: "select",
          property: "appliedParagraphStyle",
          minWidth: 124,
          render: ParagraphStyle,
        },
      ),
      c("nextText", "nextText", t(PICK.nextText), [BAR_CONTEXT.caret], {
        type: "select",
        property: "appliedCharacterStyle",
        minWidth: 116,
        aliases: ["character style", "typing"],
        // In a template field a filler keeps the author's style (09.76).
        // Typing carries the held style in one step, so one the session
        // may not write would refuse the typed text with it.
        availability: (s) =>
          s.contexts.includes(BAR_CONTEXT.field)
            ? { available: false, reason: t(TEXT.templateStyle) }
            : caretOnly(() => t(TEXT.caretOnly))(s),
        render: NextText,
      }),
      c(
        "characterStyle",
        "characterStyle",
        t(PICK.characterStyle),
        TEXT_CONTEXTS,
        {
          type: "select",
          property: "appliedCharacterStyle",
          minWidth: 104,
          availability: rangeOnly(() => t(TEXT.rangeOnly)),
          render: CharacterStyle,
        },
      ),
      c("fontFamily", "font", t(PICK.font), TEXT_CONTEXTS, {
        type: "select",
        property: "characterFontFamily",
        minWidth: 124,
        render: FontFamily,
      }),
      c("fontStyle", "font", t(PICK.face), TEXT_CONTEXTS, {
        type: "select",
        property: "characterFontStyle",
        minWidth: 72,
        aliases: ["style", "weight", "italic", "bold"],
        render: FontFace,
      }),
      c("fontSize", "sizeLeading", t(TEXT.fontSize), TEXT_CONTEXTS, {
        type: "number",
        unitPolicy: "points",
        property: "characterFontSize",
      }),
      { ...leading, render: Leading },
      c("tracking", "trackingKerning", t(TEXT.tracking), TEXT_CONTEXTS, {
        type: "number",
        property: "characterTracking",
      }),
      c("kerning", "trackingKerning", t(TEXT.kerning), TEXT_CONTEXTS, {
        type: "select",
        property: "characterKerningMethod",
        minWidth: 84,
      }),
      c("justification", "alignment", t(TEXT.alignment), TEXT_CONTEXTS, {
        type: "select",
        property: "paragraphJustification",
        minWidth: 116,
        render: JustificationButtons,
      }),
      c("textFill", "textFill", t(TEXT.ink), TEXT_CONTEXTS, {
        type: "swatch",
        property: "characterFillColor",
        minWidth: 80,
        aliases: ["colour", "color", "fill"],
        render: Ink,
      }),
      c("ligatures", "openType", t(TEXT.ligatures), TEXT_CONTEXTS, {
        type: "toggle",
        property: "characterLigatures",
        aliases: ["fi", "fl", "OpenType"],
      }),
      // Offered in More, search and Customize, placed once pinned (07.06).
      c("fractions", "openType", t(TEXT.fractions), TEXT_CONTEXTS, {
        type: "custom",
        property: "characterOtfFeatures",
        priority: 0,
        minWidth: 72,
        aliases: ["½", "1/2", "frac", "OpenType"],
        render: Fractions,
      }),
      c("ordinals", "openType", t(TEXT.ordinals), TEXT_CONTEXTS, {
        type: "custom",
        property: "characterOtfFeatures",
        priority: 0,
        minWidth: 72,
        aliases: ["1st", "ordn", "OpenType"],
        render: Ordinals,
      }),
    ],
  };
}

const buttonStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  cursor: "pointer",
};
