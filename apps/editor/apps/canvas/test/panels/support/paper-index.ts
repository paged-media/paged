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

// A fixture for the brief's 17.09 (Index), built in code: eight US Letter
// pages; page 7 holds the techniques story with the phrase "accordion
// fold", page 8 the story that receives the generated index. The
// document's index knows the topic Paper techniques with two subtopics
// (Collage, Marbling) and no references yet.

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

const TECHNIQUES = "Pleat the sheet into an accordion fold.";

/** The ids and facts `paperIndexDocument` writes. */
export const PAPER_INDEX = {
  techniques: "ptech",
  index: "pidx",
  /** The page ids, page 1 first. */
  pages: ["pp1", "pp2", "pp3", "pp4", "pp5", "pp6", "pp7", "pp8"],
  text: TECHNIQUES,
  /** "accordion fold" in content offsets (the first paragraph: one byte
   *  per character here). */
  phrase: [
    TECHNIQUES.indexOf("accordion fold"),
    TECHNIQUES.indexOf("accordion fold") + "accordion fold".length,
  ] as const,
  topics: {
    paper: "Topic/paper",
    collage: "Topic/collage",
    marbling: "Topic/marbling",
  },
} as const;

export function paperIndexDocument(): Uint8Array {
  const s = PAPER_INDEX;
  const bounds = "0 0 792 612";
  const story = (id: string, text: string) => ({
    name: `Stories/Story_${id}.xml`,
    data:
      XML +
      `<idPkg:Story ${NS}><Story Self="${id}">` +
      `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Body">` +
      `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" AppliedFont="Inter">` +
      `<Content>${text}</Content></CharacterStyleRange></ParagraphStyleRange>` +
      `</Story></idPkg:Story>`,
  });
  const frameOf: Record<string, string> = { pp7: s.techniques, pp8: s.index };
  // No stored page names: the folios are numbered from the pages' order.
  const spread = (page: string) => ({
    name: `Spreads/Spread_${page}.xml`,
    data:
      XML +
      `<idPkg:Spread ${NS}>\n<Spread Self="${page}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
      `<Page Self="${page}" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="pm"/>\n` +
      (frameOf[page]
        ? `<TextFrame Self="${page}-frame" ParentStory="${frameOf[page]}" ContentType="TextType" ItemTransform="1 0 0 1 0 0">` +
          box(72, 72, 720, 540) +
          `</TextFrame>\n`
        : "") +
      `</Spread>\n</idPkg:Spread>`,
  });
  const designmap =
    XML +
    `<?aid style="50" type="document" readerVersion="6.0" featureSet="257" product="20.0(32)"?>\n` +
    `<Document ${NS} Self="d" StoryList="${s.techniques} ${s.index}" Name="paper.indd">\n` +
    `<idPkg:Graphic src="Resources/Graphic.xml"/>\n<idPkg:Fonts src="Resources/Fonts.xml"/>\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n<idPkg:Preferences src="Resources/Preferences.xml"/>\n` +
    `<Index Self="pindex"><Topic Self="${s.topics.paper}" Name="Paper techniques">` +
    `<Topic Self="${s.topics.collage}" Name="Collage"/>` +
    `<Topic Self="${s.topics.marbling}" Name="Marbling"/>` +
    `</Topic></Index>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_pm.xml"/>\n` +
    s.pages
      .map((p) => `<idPkg:Spread src="Spreads/Spread_${p}.xml"/>\n`)
      .join("") +
    `<idPkg:Story src="Stories/Story_${s.techniques}.xml"/>\n` +
    `<idPkg:Story src="Stories/Story_${s.index}.xml"/>\n` +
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
      name: "MasterSpreads/MasterSpread_pm.xml",
      data:
        XML +
        `<idPkg:MasterSpread ${NS}><MasterSpread Self="pm" Name="A">` +
        `<Page Self="pmp" Name="A" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0"/>` +
        `</MasterSpread></idPkg:MasterSpread>`,
    },
    ...s.pages.map((p) => spread(p)),
    story(s.techniques, TECHNIQUES),
    story(s.index, "The index goes here."),
    {
      name: "XML/BackingStory.xml",
      data:
        XML +
        `<idPkg:BackingStory ${NS}><XmlStory Self="pbs"/></idPkg:BackingStory>`,
    },
  ]);
}
