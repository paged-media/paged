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

// A fixture for chapter 17's conditions studies (17.03–17.05), built in
// code with the brief's facts: three conditions (EU pricing, UK pricing,
// Credits) and two editions (Europe, United Kingdom), over two stories —
// "Material prices" on page 1 and "Stockists" on page 2. Five passages
// carry EU pricing (three in the first story, two in the second). The UK
// passage of the first story is long: in the United Kingdom edition the
// story runs past its frame, and with a grow rule it flows onto a new page.

import { storedZip } from "@paged-media/test-kit";

const NS =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const box = (t: number, l: number, b: number, r: number) =>
  `<Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>` +
  [
    [l, t],
    [r, t],
    [r, b],
    [l, b],
  ]
    .map(
      ([x, y]) =>
        `<PathPointType Anchor="${x} ${y}" LeftDirection="${x} ${y}" RightDirection="${x} ${y}"/>`,
    )
    .join("") +
  `</PathPointArray></GeometryPathType></PathGeometry></Properties>`;

const EU = "Condition/EU";
const UK = "Condition/UK";
const CREDITS = "Condition/Credits";

/** One passage: a paragraph of `text` tagged with `tags`. */
interface Passage {
  text: string;
  tags: readonly string[];
}

const LONG_UK = Array.from(
  { length: 700 },
  (_, i) => ["sterling", "post", "royal", "mail", "rate"][i % 5],
).join(" ");

/** The two stories' passages, in order. */
const STORIES: Record<"prices" | "stockists", readonly Passage[]> = {
  prices: [
    { text: "Material prices", tags: [] },
    { text: "Cotton €0.42", tags: [EU, CREDITS] },
    { text: "Kraft sheets", tags: [CREDITS] },
    { text: LONG_UK, tags: [UK] },
    { text: "Shipping €4", tags: [EU] },
    { text: "VAT included", tags: [EU] },
  ],
  stockists: [
    { text: "Stockists", tags: [] },
    { text: "Paris and Berlin", tags: [EU] },
    { text: "London", tags: [UK] },
    { text: "Vienna", tags: [EU] },
  ],
};

/** `[start, end)` of each passage in story characters (what `storyRange`
 *  counts: a paragraph break is no character). */
function spans(passages: readonly Passage[]): Array<[number, number]> {
  let at = 0;
  return passages.map((p) => {
    const span: [number, number] = [at, at + [...p.text].length];
    at = span[1];
    return span;
  });
}

/** The ids and facts `editionsDocument` writes. */
export const EDITIONS = {
  conditions: { eu: EU, uk: UK, credits: CREDITS },
  names: { eu: "EU pricing", uk: "UK pricing", credits: "Credits" },
  sets: { europe: "ConditionSet/Europe", uk: "ConditionSet/UK" },
  setNames: { europe: "Europe", uk: "United Kingdom" },
  stories: { prices: "eps", stockists: "ess" },
  pages: { prices: "ep1", stockists: "ep2" },
  passages: STORIES,
  /** Each story's passage spans, by index into `passages`. */
  spans: { prices: spans(STORIES.prices), stockists: spans(STORIES.stockists) },
  /** The five EU pricing passages, as `[story, passage index]`. */
  euPassages: [
    ["eps", 1],
    ["eps", 4],
    ["eps", 5],
    ["ess", 1],
    ["ess", 3],
  ] as ReadonlyArray<readonly ["eps" | "ess", number]>,
} as const;

/** The `storyRange` address of passage `index` of `story`. */
export function passageAddress(story: "eps" | "ess", index: number): string {
  const key = story === "eps" ? "prices" : "stockists";
  const [start, end] = EDITIONS.spans[key][index]!;
  return `storyRange:${story}@${start}..${end}`;
}

/** Content offsets (caret units: UTF-8 bytes, one per paragraph break) of
 *  passage `index`'s start and end. */
export function passageContent(
  story: "eps" | "ess",
  index: number,
): [number, number] {
  const passages = STORIES[story === "eps" ? "prices" : "stockists"];
  const utf8 = new TextEncoder();
  let at = 0;
  for (let i = 0; i < index; i++)
    at += utf8.encode(passages[i]!.text).length + 1;
  return [at, at + utf8.encode(passages[index]!.text).length];
}

/** Two US Letter pages, one story each, with the conditions applied in
 *  the Europe edition (EU pricing and Credits shown, UK pricing hidden). */
export function editionsDocument(): Uint8Array {
  const bounds = "0 0 792 612";
  const para = (p: Passage, last: boolean) =>
    `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Body">` +
    `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" AppliedFont="Inter"` +
    (p.tags.length ? ` AppliedConditions="${p.tags.join(" ")}"` : "") +
    `><Content>${p.text}</Content>${last ? "" : "<Br/>"}</CharacterStyleRange></ParagraphStyleRange>`;
  const story = (id: string, passages: readonly Passage[]) => ({
    name: `Stories/Story_${id}.xml`,
    data:
      XML +
      `<idPkg:Story ${NS}><Story Self="${id}">` +
      passages.map((p, i) => para(p, i === passages.length - 1)).join("") +
      `</Story></idPkg:Story>`,
  });
  const spread = (page: string, frame: string, storyId: string) => ({
    name: `Spreads/Spread_${page}.xml`,
    data:
      XML +
      `<idPkg:Spread ${NS}>\n<Spread Self="${page}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
      `<Page Self="${page}" Name="${page === EDITIONS.pages.prices ? 1 : 2}" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="em"/>\n` +
      `<TextFrame Self="${frame}" ParentStory="${storyId}" ContentType="TextType" ItemTransform="1 0 0 1 0 0">` +
      box(72, 72, 720, 540) +
      `</TextFrame>\n</Spread>\n</idPkg:Spread>`,
  });
  const visibility = (pairs: ReadonlyArray<readonly [string, boolean]>) =>
    `<Properties><SetConditions>` +
    pairs
      .map(([c, v]) => `<VisibilityPair Condition="${c}" Visibility="${v}"/>`)
      .join("") +
    `</SetConditions></Properties>`;
  const s = EDITIONS;
  const designmap =
    XML +
    `<?aid style="50" type="document" readerVersion="6.0" featureSet="257" product="20.0(32)"?>\n` +
    `<Document ${NS} Self="d" StoryList="${s.stories.prices} ${s.stories.stockists}" Name="issue.indd">\n` +
    `<idPkg:Graphic src="Resources/Graphic.xml"/>\n<idPkg:Fonts src="Resources/Fonts.xml"/>\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n<idPkg:Preferences src="Resources/Preferences.xml"/>\n` +
    `<Condition Self="${EU}" Name="${s.names.eu}" Visible="true" IndicatorMethod="UseHighlight"/>\n` +
    `<Condition Self="${UK}" Name="${s.names.uk}" Visible="false" IndicatorMethod="UseHighlight"/>\n` +
    `<Condition Self="${CREDITS}" Name="${s.names.credits}" Visible="true" IndicatorMethod="UseUnderline"/>\n` +
    `<ConditionSet Self="${s.sets.europe}" Name="${s.setNames.europe}">` +
    visibility([
      [EU, true],
      [UK, false],
      [CREDITS, true],
    ]) +
    `</ConditionSet>\n` +
    `<ConditionSet Self="${s.sets.uk}" Name="${s.setNames.uk}">` +
    visibility([
      [EU, false],
      [UK, true],
      [CREDITS, true],
    ]) +
    `</ConditionSet>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_em.xml"/>\n` +
    `<idPkg:Spread src="Spreads/Spread_${s.pages.prices}.xml"/>\n` +
    `<idPkg:Spread src="Spreads/Spread_${s.pages.stockists}.xml"/>\n` +
    `<idPkg:Story src="Stories/Story_${s.stories.prices}.xml"/>\n` +
    `<idPkg:Story src="Stories/Story_${s.stories.stockists}.xml"/>\n` +
    `<idPkg:BackingStory src="XML/BackingStory.xml"/>\n</Document>`;
  const empty = (tag: string) => `${XML}<idPkg:${tag} ${NS}/>`;
  return storedZip([
    { name: "mimetype", data: "application/vnd.adobe.indesign-idml-package" },
    { name: "designmap.xml", data: designmap },
    {
      name: "META-INF/container.xml",
      data:
        XML +
        `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">` +
        `<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>`,
    },
    {
      name: "Resources/Graphic.xml",
      data:
        XML +
        `<idPkg:Graphic ${NS}>` +
        `<Color Self="Color/Black" Model="Process" Space="CMYK" ColorValue="0 0 0 100" Name="Black"/>` +
        `<Swatch Self="Swatch/None" Name="None"/></idPkg:Graphic>`,
    },
    { name: "Resources/Fonts.xml", data: empty("Fonts") },
    {
      name: "Resources/Styles.xml",
      data:
        XML +
        `<idPkg:Styles ${NS}><RootCharacterStyleGroup Self="rcs">` +
        `<CharacterStyle Self="CharacterStyle/$ID/[No character style]" Name="$ID/[No character style]"/>` +
        `</RootCharacterStyleGroup><RootParagraphStyleGroup Self="rps">` +
        `<ParagraphStyle Self="ParagraphStyle/$ID/[No paragraph style]" Name="$ID/[No paragraph style]"/>` +
        `<ParagraphStyle Self="ParagraphStyle/Body" Name="Body" PointSize="12" Leading="14"/>` +
        `</RootParagraphStyleGroup></idPkg:Styles>`,
    },
    { name: "Resources/Preferences.xml", data: empty("Preferences") },
    {
      name: "MasterSpreads/MasterSpread_em.xml",
      data:
        XML +
        `<idPkg:MasterSpread ${NS}><MasterSpread Self="em" Name="A">` +
        `<Page Self="emp" Name="A" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0"/>` +
        `</MasterSpread></idPkg:MasterSpread>`,
    },
    spread(s.pages.prices, "ef1", s.stories.prices),
    spread(s.pages.stockists, "ef2", s.stories.stockists),
    story(s.stories.prices, STORIES.prices),
    story(s.stories.stockists, STORIES.stockists),
    {
      name: "XML/BackingStory.xml",
      data:
        XML +
        `<idPkg:BackingStory ${NS}><XmlStory Self="bs"/></idPkg:BackingStory>`,
    },
  ]);
}
