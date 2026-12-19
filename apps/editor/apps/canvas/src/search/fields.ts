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

// THE FIELDS SEARCH FINDS (Direct Layout MN-2; the brief's chapter 02,
// task 2, and study 11.37): "leading" finds Leading, and Enter moves focus
// to that field in Properties with its value untouched; nothing is
// written. "Pin to bar" keeps the field on the control bar, offered only
// while the bar takes pins (`barPinsOf`). A field whose section is not
// shown for the selection says what is missing.
//
// The index names the inspector's fields by their binding path, so a
// field found here is the field Properties renders (the panel's test holds
// every entry to a real control).

import {
  barPinsOf,
  cockpitActionsOf,
  editorRootOf,
  queryEditor,
  type EditorScope,
  type FeatureId,
  type SearchProviderContribution,
  type SearchResult,
} from "@paged-media/shell";
import type { Strings } from "@paged-media/strings";

import {
  focusInspectorField,
  PROPERTIES_PANEL_ID,
} from "../panels/inspector/inspector-focus";
import { M } from "./messages";

export const FIELDS_SEARCH_PROVIDER = "paged.search.fields";

type Section = "character" | "paragraph" | "object" | "stroke";

/** One field of Properties search finds. */
export interface FieldEntry {
  /** Its binding path, the `data-control` it renders. */
  readonly path: string;
  /** The section it sits in (`data-properties-section`). */
  readonly section: Section;
  /** Its name. */
  readonly label: string;
  /** The element that takes focus inside the control. */
  readonly control: "input" | "select";
  /** More words it is found by (English; the label is found in every
   *  language). */
  readonly words?: readonly string[];
}

const SECTION_LABEL: Record<Section, string> = {
  character: M.sectionCharacter,
  paragraph: M.sectionParagraph,
  object: M.sectionObject,
  stroke: M.sectionStroke,
};

/** The fields search finds, in the inspector's order. */
export const SEARCH_FIELDS: readonly FieldEntry[] = [
  {
    path: "characterFontStyle",
    section: "character",
    label: M.fontStyle,
    control: "select",
    words: ["weight", "bold", "italic"],
  },
  {
    path: "characterFontSize",
    section: "character",
    label: M.fontSize,
    control: "input",
    words: ["type size", "point size", "size"],
  },
  {
    path: "characterLeading",
    section: "character",
    label: M.leading,
    control: "input",
    words: ["line spacing", "line height"],
  },
  {
    path: "characterTracking",
    section: "character",
    label: M.tracking,
    control: "input",
    words: ["letter spacing", "letterspacing"],
  },
  {
    path: "characterKerningMethod",
    section: "character",
    label: M.kerning,
    control: "select",
    words: ["metrics", "optical"],
  },
  {
    path: "characterBaselineShift",
    section: "character",
    label: M.baselineShift,
    control: "input",
    words: ["raise", "lower"],
  },
  {
    path: "characterHorizontalScale",
    section: "character",
    label: M.horizontalScale,
    control: "input",
    words: ["condense", "expand", "width"],
  },
  {
    path: "characterVerticalScale",
    section: "character",
    label: M.verticalScale,
    control: "input",
    words: ["height"],
  },
  {
    path: "characterSkew",
    section: "character",
    label: M.skew,
    control: "input",
    words: ["slant", "oblique", "false italic"],
  },
  {
    path: "characterLanguage",
    section: "character",
    label: M.language,
    control: "select",
    words: ["hyphenation language", "dictionary"],
  },
  {
    path: "paragraphLeftIndent",
    section: "paragraph",
    label: M.leftIndent,
    control: "input",
    words: ["indent"],
  },
  {
    path: "paragraphRightIndent",
    section: "paragraph",
    label: M.rightIndent,
    control: "input",
    words: ["indent"],
  },
  {
    path: "paragraphFirstLineIndent",
    section: "paragraph",
    label: M.firstLineIndent,
    control: "input",
    words: ["indent"],
  },
  {
    path: "paragraphSpaceBefore",
    section: "paragraph",
    label: M.spaceBefore,
    control: "input",
    words: ["paragraph spacing"],
  },
  {
    path: "paragraphSpaceAfter",
    section: "paragraph",
    label: M.spaceAfter,
    control: "input",
    words: ["paragraph spacing"],
  },
  {
    path: "paragraphDropCapCharacters",
    section: "paragraph",
    label: M.dropCapCharacters,
    control: "input",
    words: ["initial"],
  },
  {
    path: "paragraphDropCapLines",
    section: "paragraph",
    label: M.dropCapLines,
    control: "input",
    words: ["initial"],
  },
  {
    path: "frameOpacity",
    section: "object",
    label: M.opacity,
    control: "input",
    words: ["transparency", "alpha"],
  },
  {
    path: "frameStrokeWeight",
    section: "stroke",
    label: M.strokeWeight,
    control: "input",
    words: ["line width", "border", "outline"],
  },
];

/** The CSS selector of a field's control in Properties. */
export function fieldSelector(entry: FieldEntry): string {
  return `[data-properties-section="${entry.section}"] [data-control="${entry.path}"] ${entry.control}`;
}

/** What Properties must offer for search to find its fields. */
const FIELD_FEATURES: readonly FeatureId[] = [`panel:${PROPERTIES_PANEL_ID}`];

const nextFrame = () =>
  new Promise<void>((resolve) =>
    typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(() => resolve())
      : setTimeout(resolve, 16),
  );

/** Open Properties, open the field's section where it is collapsed, and
 *  focus the field (`focusInspectorField`): its value stays as it is. */
export async function revealField(
  scope: EditorScope,
  entry: FieldEntry,
  opener: Element | null,
): Promise<HTMLElement | null> {
  cockpitActionsOf(scope).openPanel?.(PROPERTIES_PANEL_ID, { activate: true });
  for (let i = 0; i < 30; i++) {
    const section = queryEditor<HTMLElement>(
      editorRootOf(scope),
      `[data-properties-panel] [data-inspector-section="${entry.section}"]`,
    );
    if (section) {
      if (section.getAttribute("data-section-open") === "false")
        section
          .querySelector<HTMLElement>(
            `[data-section-header="${entry.section}"]`,
          )
          ?.click();
      break;
    }
    await nextFrame();
  }
  return focusInspectorField(scope, fieldSelector(entry), opener);
}

/** Where the user is, as the fields need it. */
interface Where {
  text: boolean;
  object: boolean;
}

function whereOf(state: unknown): Where {
  const paged = state as {
    selection?: { elementSelection?: readonly unknown[] };
    contentSelection?: { contentSelection?: unknown };
  } | null;
  return {
    text: paged?.contentSelection?.contentSelection != null,
    object: (paged?.selection?.elementSelection?.length ?? 0) > 0,
  };
}

function reasonFor(
  entry: FieldEntry,
  where: Where,
  strings: Strings,
): string | null {
  const text = entry.section === "character" || entry.section === "paragraph";
  if (text) return where.text ? null : strings.t(M.needsText);
  return where.object && !where.text ? null : strings.t(M.needsObject);
}

export function fieldsSearchProvider(): SearchProviderContribution {
  return {
    id: FIELDS_SEARCH_PROVIDER,
    order: 20,
    heading: (strings) => strings.t(M.fields),
    results: ({ state, scope, strings }) => {
      const where = whereOf(state);
      const pins = barPinsOf(scope);
      return SEARCH_FIELDS.map((entry): SearchResult => {
        const label = strings.t(entry.label);
        const section = strings.t(SECTION_LABEL[entry.section]);
        const context =
          entry.section === "character" || entry.section === "paragraph"
            ? "text"
            : "object";
        return {
          id: entry.path,
          title: label,
          detail: strings.t(M.inSection, { section }),
          keywords: [label, section, entry.path, ...(entry.words ?? [])],
          icon: "ui-target",
          features: FIELD_FEATURES,
          reason: reasonFor(entry, where, strings),
          primary: {
            id: "reveal",
            label: strings.t(M.revealControl),
            run: ({ scope: at, opener }) => revealField(at, entry, opener),
          },
          secondary: pins.handler()
            ? [
                {
                  id: "pin",
                  label: strings.t(M.pinToBar),
                  run: () =>
                    pins.pin({
                      control: entry.path,
                      context,
                      label,
                      features: FIELD_FEATURES,
                    }),
                },
              ]
            : [],
        };
      });
    },
  };
}
