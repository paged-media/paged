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

// The Paragraph panel's sections (Direct Layout 17.11; editor ADR 1251),
// each a composition of live fields over the paragraph's paths:
//
//   Indents and spacing    open: the indents, the spacing, Hyphenate
//   Keep options           "With next 2 lines"
//   First and last line    their indents, and the diagram of all four
//   Rules and drop caps    the drop cap, and the rule above and below
//   Span columns
//   Justification          ragged lines, a single word, auto leading
//
// The alignment is a composition of its own: a tall panel shows it over
// the sections, a low one as the menu beside Hyphenate (align-menu.tsx).
// What is not a field of the catalogue (the section's pin, the diagram,
// the rules, whose whole struct is one value) the caller passes in
// (`ParagraphParts`).
//
// "Align to baseline grid" has no paragraph path on the wire: it is
// omitted, not shown as a dead switch (ADR 1248, DL-D6). The keep counts
// are `Value::Length` (a count; the em-dash is inherited), the break rule
// IDML's `StartParagraph` string. Content-scope bindings: the engine
// rounds the range to whole paragraphs.

import type { Binding, CompositionNode } from "@paged-media/catalog";
import type { PropertyPath } from "@paged-media/client";
import type { ReactNode } from "react";
import {
  PAGED_INPUT_LENGTH,
  PAGED_INPUT_NUMERIC_SCRUB,
  PAGED_INPUT_PROPERTY,
  PAGED_INPUT_SELECT,
  PAGED_INPUT_TOGGLE_GROUP,
  PAGED_LAYOUT_CLUSTER,
  PAGED_LAYOUT_SECTION,
  asPropertyFields,
} from "@paged-media/shell";
import { defineMessages, type Strings } from "@paged-media/strings";

const M = defineMessages("app.paragraphComposition", {
  alignJustify: "Justify, last line left",
  linesSuffix: "lines",
  styleDefault: "[Style default]",
  indentsAndSpacing: "Indents and spacing",
  keepOptions: "Keep options",
  keepWithNext: "Keep with next",
  withNext: "With next",
  keepLinesTogether: "Keep lines together",
  allLinesInParagraph: "All lines in paragraph",
  startParagraph: "Start paragraph",
  anywhere: "Anywhere",
  inNextColumn: "In next column",
  inNextFrame: "In next frame",
  onNextPage: "On next page",
  onNextOddPage: "On next odd page",
  onNextEvenPage: "On next even page",
  spanColumns: "Span columns",
  paragraphLayout: "Paragraph layout",
  singleColumn: "Single column",
  splitColumn: "Split column",
  columns: "Columns",
  all: "All",
  align: "Align",
  firstAndLastLine: "First and last line",
  firstLineIndent: "First line indent",
  lastLineIndent: "Last line indent",
  first: "First",
  last: "Last",
  rulesAndDropCaps: "Rules and drop caps",
  dropCapLetters: "Drop cap letters",
  dropCapLines: "Drop cap lines",
  none: "None",
  off: "Off",
  standard: "Standard",
  hyphenate: "Hyphenate",
  justification: "Justification",
  balanceRaggedLines: "Balance ragged lines",
  noBalancing: "No balancing",
  fullyBalanced: "Fully balanced",
  pyramid: "Pyramid",
  vee: "Vee",
  autoLeading: "Auto leading",
  singleWord: "Single word",
  fullJustify: "Full justify",
  alignLeft: "Align left",
  alignCenter: "Align center",
  alignRight: "Align right",
  startLines: "Start lines",
  endLines: "End lines",
  spaceBefore: "Space before",
  spaceAfter: "Space after",
  insideGutter: "Inside gutter",
  outsideGutter: "Outside gutter",
  leftIndent: "Left indent",
  rightIndent: "Right indent",
});

/** Content-scope binding over one paragraph path. */
function para(path: PropertyPath): Record<string, Binding> {
  return {
    value: {
      kind: "selectionProperty" as const,
      scope: "content" as const,
      path,
    },
  };
}

/** The "inherit" option every paragraph-level enum select carries: the
 *  engine stores the empty string as "no override", so the paragraph
 *  takes its style's value. */
const styleDefault = (strings: Strings) => ({
  value: "",
  label: strings.t(M.styleDefault),
});

/** What the sections hold beside their fields, each drawn by the caller. */
export interface ParagraphParts {
  /** At the end of Indents and spacing's heading. */
  pin?: ReactNode;
  /** Beside Hyphenate. */
  align?: ReactNode;
  /** Under the first and last line's indents. */
  diagram?: ReactNode;
  /** Under the drop cap, and their names for the inspector's search. */
  rules?: ReactNode;
  ruleNames?: readonly string[];
}

/** A field under its own label, as half of a pair or alone. */
const field = (
  catalogId: string,
  label: string,
  path: string,
  props: Record<string, unknown> = {},
): CompositionNode => ({
  catalogId,
  props: { label, labelPosition: "stack", ...props },
  bindings: para(path as PropertyPath),
});

const pair = (...children: CompositionNode[]): CompositionNode => ({
  catalogId: PAGED_LAYOUT_CLUSTER,
  props: { count: 2 },
  bindings: {},
  children,
});

/** A checkbox (the toggle's other face) with its words beside it. */
const check = (
  label: string,
  path: string,
  props: Record<string, unknown> = {},
): CompositionNode => ({
  catalogId: PAGED_INPUT_PROPERTY,
  props: {
    label,
    path,
    scope: "content",
    style: "checkbox",
    provenance: true,
    ...props,
  },
  bindings: {},
});

const section = (
  title: string,
  children: CompositionNode[],
  props: Record<string, unknown> = {},
): CompositionNode => ({
  catalogId: PAGED_LAYOUT_SECTION,
  props: {
    title,
    collapsible: true,
    defaultOpen: false,
    brief: true,
    ...props,
  },
  bindings: {},
  children,
});

/** The four alignments, as a row over the sections. */
export function alignComposition(strings: Strings): CompositionNode {
  return asPropertyFields(
    {
      catalogId: PAGED_INPUT_TOGGLE_GROUP,
      props: {
        fill: true,
        options: [
          {
            value: "LeftAlign",
            label: "ui-align-left",
            title: strings.t(M.alignLeft),
          },
          {
            value: "CenterAlign",
            label: "ui-align-center",
            title: strings.t(M.alignCenter),
          },
          {
            value: "RightAlign",
            label: "ui-align-right",
            title: strings.t(M.alignRight),
          },
          {
            value: "LeftJustified",
            label: "ui-align-justify",
            title: strings.t(M.alignJustify),
          },
        ],
      },
      bindings: para("paragraphJustification"),
    },
    { provenance: true },
  );
}

/** The fields of Indents and spacing: what its pin keeps on the bar. */
export const indentFields = (strings: Strings) => [
  { path: "paragraphLeftIndent", label: strings.t(M.leftIndent) },
  { path: "paragraphRightIndent", label: strings.t(M.rightIndent) },
  { path: "paragraphSpaceBefore", label: strings.t(M.spaceBefore) },
  { path: "paragraphSpaceAfter", label: strings.t(M.spaceAfter) },
];

export const indentsTitle = (strings: Strings): string =>
  strings.t(M.indentsAndSpacing);

function indentsSection(
  strings: Strings,
  parts: ParagraphParts,
): CompositionNode {
  const [left, right, before, after] = indentFields(strings).map((f) =>
    field(PAGED_INPUT_LENGTH, f.label, f.path),
  );
  return section(
    indentsTitle(strings),
    [
      pair(left!, right!),
      pair(before!, after!),
      check(strings.t(M.hyphenate), "paragraphHyphenation", {
        trailing: parts.align,
      }),
    ],
    { defaultOpen: true, resting: strings.t(M.none), aside: parts.pin },
  );
}

/** InDesign's Keep Options dialog. */
function keepOptionsSection(strings: Strings): CompositionNode {
  return section(
    strings.t(M.keepOptions),
    [
      pair(
        field(
          PAGED_INPUT_NUMERIC_SCRUB,
          strings.t(M.keepWithNext),
          "paragraphKeepWithNext",
          {
            suffix: strings.t(M.linesSuffix),
            briefWords: strings.t(M.withNext),
          },
        ),
        field(
          PAGED_INPUT_SELECT,
          strings.t(M.startParagraph),
          "paragraphStartParagraph",
          {
            resting: ["Anywhere"],
            options: [
              styleDefault(strings),
              { value: "Anywhere", label: strings.t(M.anywhere) },
              { value: "NextColumn", label: strings.t(M.inNextColumn) },
              { value: "NextFrame", label: strings.t(M.inNextFrame) },
              { value: "NextPage", label: strings.t(M.onNextPage) },
              { value: "NextOddPage", label: strings.t(M.onNextOddPage) },
              { value: "NextEvenPage", label: strings.t(M.onNextEvenPage) },
            ],
          },
        ),
      ),
      check(strings.t(M.keepLinesTogether), "paragraphKeepLinesTogether"),
      check(strings.t(M.allLinesInParagraph), "paragraphKeepAllLinesTogether"),
      // "At start/end of paragraph": the orphan and widow counts the engine
      // applies while keep-lines is on and all-lines is off. They rest in
      // the short form, as without keep-lines they do nothing.
      pair(
        field(
          PAGED_INPUT_NUMERIC_SCRUB,
          strings.t(M.startLines),
          "paragraphKeepFirstLines",
          { resting: [2] },
        ),
        field(
          PAGED_INPUT_NUMERIC_SCRUB,
          strings.t(M.endLines),
          "paragraphKeepLastLines",
          { resting: [2] },
        ),
      ),
    ],
    { resting: strings.t(M.off) },
  );
}

function linesSection(
  strings: Strings,
  parts: ParagraphParts,
): CompositionNode {
  return section(
    strings.t(M.firstAndLastLine),
    [
      pair(
        field(
          PAGED_INPUT_LENGTH,
          strings.t(M.firstLineIndent),
          "paragraphFirstLineIndent",
          { briefWords: strings.t(M.first) },
        ),
        field(
          PAGED_INPUT_LENGTH,
          strings.t(M.lastLineIndent),
          "paragraphLastLineIndent",
          { briefWords: strings.t(M.last) },
        ),
      ),
    ],
    { resting: strings.t(M.none), after: parts.diagram },
  );
}

function rulesSection(
  strings: Strings,
  parts: ParagraphParts,
): CompositionNode {
  return section(
    strings.t(M.rulesAndDropCaps),
    [
      pair(
        field(
          PAGED_INPUT_NUMERIC_SCRUB,
          strings.t(M.dropCapLetters),
          "paragraphDropCapCharacters",
        ),
        field(
          PAGED_INPUT_NUMERIC_SCRUB,
          strings.t(M.dropCapLines),
          "paragraphDropCapLines",
          // One line is no drop cap.
          { resting: [1] },
        ),
      ),
    ],
    {
      resting: strings.t(M.none),
      searchTerms: parts.ruleNames ?? [],
      after: parts.rules,
    },
  );
}

/** InDesign's Span Columns dialog. The layout and the column count are
 *  text (the count is "All" or a whole number, an enum-or-number no length
 *  can say); the four spacings are lengths in points. */
function spanColumnsSection(strings: Strings): CompositionNode {
  return section(
    strings.t(M.spanColumns),
    [
      pair(
        field(
          PAGED_INPUT_SELECT,
          strings.t(M.paragraphLayout),
          "paragraphSpanColumnType",
          {
            briefWords: "",
            resting: ["SingleColumn"],
            options: [
              styleDefault(strings),
              { value: "SingleColumn", label: strings.t(M.singleColumn) },
              { value: "SpanColumns", label: strings.t(M.spanColumns) },
              { value: "SplitColumns", label: strings.t(M.splitColumn) },
            ],
          },
        ),
        field(
          PAGED_INPUT_SELECT,
          strings.t(M.columns),
          "paragraphSpanSplitColumnCount",
          {
            resting: ["All", "1"],
            options: [
              styleDefault(strings),
              { value: "All", label: strings.t(M.all) },
              { value: "2", label: "2" },
              { value: "3", label: "3" },
              { value: "4", label: "4" },
              { value: "5", label: "5" },
              { value: "6", label: "6" },
            ],
          },
        ),
      ),
      pair(
        field(
          PAGED_INPUT_LENGTH,
          strings.t(M.spaceBefore),
          "paragraphSpanColumnMinSpaceBefore",
        ),
        field(
          PAGED_INPUT_LENGTH,
          strings.t(M.spaceAfter),
          "paragraphSpanColumnMinSpaceAfter",
        ),
      ),
      pair(
        field(
          PAGED_INPUT_LENGTH,
          strings.t(M.insideGutter),
          "paragraphSplitColumnInsideGutter",
        ),
        field(
          PAGED_INPUT_LENGTH,
          strings.t(M.outsideGutter),
          "paragraphSplitColumnOutsideGutter",
        ),
      ),
    ],
    { resting: strings.t(M.singleColumn) },
  );
}

/** InDesign's Balance Ragged Lines, and of its Justification dialog Auto
 *  Leading and Single Word Justification. */
function justificationSection(strings: Strings): CompositionNode {
  return section(
    strings.t(M.justification),
    [
      pair(
        field(
          PAGED_INPUT_SELECT,
          strings.t(M.balanceRaggedLines),
          "paragraphBalanceRaggedLines",
          {
            briefWords: "",
            resting: ["NoBalancing"],
            options: [
              styleDefault(strings),
              { value: "NoBalancing", label: strings.t(M.noBalancing) },
              { value: "FullyBalanced", label: strings.t(M.fullyBalanced) },
              { value: "PyramidShape", label: strings.t(M.pyramid) },
              { value: "VeeShape", label: strings.t(M.vee) },
            ],
          },
        ),
        field(
          PAGED_INPUT_SELECT,
          strings.t(M.singleWord),
          "paragraphSingleWordJustification",
          {
            resting: ["FullyJustified"],
            options: [
              styleDefault(strings),
              { value: "FullyJustified", label: strings.t(M.fullJustify) },
              { value: "LeftAlign", label: strings.t(M.alignLeft) },
              { value: "CenterAlign", label: strings.t(M.alignCenter) },
              { value: "RightAlign", label: strings.t(M.alignRight) },
            ],
          },
        ),
      ),
      pair(
        field(
          PAGED_INPUT_NUMERIC_SCRUB,
          strings.t(M.autoLeading),
          "paragraphAutoLeading",
          { suffix: "%", resting: [120] },
        ),
      ),
    ],
    { resting: strings.t(M.standard) },
  );
}

// ADR 323: every field is a schema-driven `PropertyField`. Its type comes
// from the target's schema row, it reads and writes through `host.objects`
// (one batch is one undo step over a multi-selection), and it offers "Bind
// to data…" with a binding badge.
export function paragraphSections(
  strings: Strings,
  parts: ParagraphParts = {},
): CompositionNode[] {
  return [
    indentsSection(strings, parts),
    keepOptionsSection(strings),
    linesSection(strings, parts),
    rulesSection(strings, parts),
    spanColumnsSection(strings),
    justificationSection(strings),
  ].map((node) => asPropertyFields(node, { provenance: true }));
}
