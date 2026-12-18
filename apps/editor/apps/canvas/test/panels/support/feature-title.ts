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

// A fixture for chapter 02's task 1 ("Tighten one headline, then change
// the style"), built in code with the fieldwork's facts: a paragraph style
// "Feature title" at 112 pt leading with 12 uses on 8 pages, and a thread
// that carries the last story from page 8 onto page 9, so a change of the
// style moves a page no use stands on. The headline on page 6 is the one
// the journey tightens to a local 106 pt.

import { storedZip } from "@paged-media/test-kit";

const NS =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const TITLES_PER_PAGE = [2, 2, 2, 2, 1, 1, 1, 1];

/** Every story opens with a kicker line, so a title's leading (the space
 *  above its line) moves what follows it. */
const KICKER = "In this issue";

/** The ids and facts `featureTitleDocument` writes. */
export const FEATURE = {
  style: "ParagraphStyle/Feature title",
  styleName: "Feature title",
  address: "style:paragraph/ParagraphStyle/Feature title",
  leading: 112,
  size: 40,
  uses: TITLES_PER_PAGE.reduce((a, b) => a + b, 0),
  usePages: TITLES_PER_PAGE.length,
  pages: TITLES_PER_PAGE.length + 1,
  /** The page-6 story and its headline (after the story's kicker). */
  headlineStory: "fs6",
  headline: "Harbour",
  /** Where the headline starts in its story, as the engine counts it:
   *  right after the kicker's text. */
  headlineStart: KICKER.length,
  /** The same place as a text selection counts it (content offsets: the
   *  break after the kicker counts one). */
  headlineContentStart: KICKER.length + 1,
  /** The story threaded from page 8 to page 9. */
  threadStory: "fs8",
} as const;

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

const NAMES = [
  "Tides",
  "Salt",
  "Ropes",
  "Gulls",
  "Nets",
  "Harbour",
  "Ferry",
  "Light",
  "Docks",
  "Wharf",
  "Buoys",
  "Keel",
];

const para = (style: string, text: string) =>
  `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/${style}">` +
  `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" AppliedFont="Inter">` +
  `<Content>${text}</Content><Br/></CharacterStyleRange></ParagraphStyleRange>`;

const body = (words: number) =>
  Array.from(
    { length: words },
    (_, i) => ["sea", "wind", "stone", "boat", "line"][i % 5],
  ).join(" ");

/** Nine US Letter pages: pages 1–8 carry one story each, with one or two
 *  Feature titles and body text; page 8's story continues on page 9. */
export function featureTitleDocument(): Uint8Array {
  const bounds = "0 0 792 612";
  const pages = Array.from({ length: FEATURE.pages }, (_, i) => `fp${i + 1}`);
  const stories = TITLES_PER_PAGE.map((_, i) => `fs${i + 1}`);
  let title = 0;
  const storyXml = stories.map((id, i) => {
    const titles = TITLES_PER_PAGE[i]!;
    const last = i === stories.length - 1;
    let content = para("Body", KICKER);
    for (let t = 0; t < titles; t++) {
      // Page 6's story opens with "Harbour", the headline the journey
      // tightens.
      const name =
        i === 5 && t === 0 ? FEATURE.headline : NAMES[title % NAMES.length]!;
      title++;
      content += para(FEATURE.styleName, name);
      content += para("Body", body(last ? 900 : 30));
    }
    return {
      name: `Stories/Story_${id}.xml`,
      data:
        XML +
        `<idPkg:Story ${NS}><Story Self="${id}">${content}</Story></idPkg:Story>`,
    };
  });
  const frame = (page: number, story: string, extra = "") =>
    `<TextFrame Self="ff${page}" ParentStory="${story}" ContentType="TextType" ItemTransform="1 0 0 1 0 0"${extra}>` +
    box(72, 72, 720, 540) +
    `</TextFrame>`;
  const spread = (i: number) => {
    const page = pages[i]!;
    const items =
      i < 7
        ? frame(i + 1, stories[i]!)
        : i === 7
          ? frame(8, stories[7]!, ' NextTextFrame="ff9"')
          : frame(9, stories[7]!, ' PreviousTextFrame="ff8"');
    return {
      name: `Spreads/Spread_${page}.xml`,
      data:
        XML +
        `<idPkg:Spread ${NS}>\n<Spread Self="${page}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
        `<Page Self="${page}" Name="${i + 1}" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="fm"/>\n` +
        items +
        `\n</Spread>\n</idPkg:Spread>`,
    };
  };
  const designmap =
    XML +
    `<?aid style="50" type="document" readerVersion="6.0" featureSet="257" product="20.0(32)"?>\n` +
    `<Document ${NS} Self="d" StoryList="${stories.join(" ")}" Name="feature.indd">\n` +
    `<idPkg:Graphic src="Resources/Graphic.xml"/>\n<idPkg:Fonts src="Resources/Fonts.xml"/>\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n<idPkg:Preferences src="Resources/Preferences.xml"/>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_fm.xml"/>\n` +
    pages
      .map((p) => `<idPkg:Spread src="Spreads/Spread_${p}.xml"/>\n`)
      .join("") +
    stories
      .map((s) => `<idPkg:Story src="Stories/Story_${s}.xml"/>\n`)
      .join("") +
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
        `<ParagraphStyle Self="${FEATURE.style}" Name="${FEATURE.styleName}" PointSize="${FEATURE.size}" Leading="${FEATURE.leading}"/>` +
        `<ParagraphStyle Self="ParagraphStyle/Body" Name="Body" PointSize="12" Leading="14"/>` +
        `</RootParagraphStyleGroup></idPkg:Styles>`,
    },
    { name: "Resources/Preferences.xml", data: empty("Preferences") },
    {
      name: "MasterSpreads/MasterSpread_fm.xml",
      data:
        XML +
        `<idPkg:MasterSpread ${NS}><MasterSpread Self="fm" Name="A">` +
        `<Page Self="fmp" Name="A" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0"/>` +
        `</MasterSpread></idPkg:MasterSpread>`,
    },
    ...pages.map((_, i) => spread(i)),
    ...storyXml,
    {
      name: "XML/BackingStory.xml",
      data:
        XML +
        `<idPkg:BackingStory ${NS}><XmlStory Self="bs"/></idPkg:BackingStory>`,
    },
  ]);
}
