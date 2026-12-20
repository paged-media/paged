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

// Fixtures for the check results' tests (Preflight, Health, Output
// readiness, the Prepress and Export bars): a two-page document whose
// second page holds a named text frame of one story in Inter, so the text
// lays out once Inter is registered and a long insert makes it overset
// there. Built in code like everything in the lane.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Mutation } from "@paged-media/client";
import { storedZip } from "@paged-media/test-kit";

import type { PanelHarness } from "../harness";

const NS =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** The ids and names `checksDocument` writes. */
export const CHECKS = {
  page1: "cp1",
  page2: "cp2",
  story: "cmain",
  frame: { kind: "textFrame", id: "cfinal" } as const,
  frameName: "Final frame",
  text: "A short story that fits.",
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

/** Two US Letter pages; page 2 carries the text frame "Final frame".
 *  `attributes` are written on the designmap's Document, as the colour
 *  profiles a file declares are. */
export function checksDocument(attributes = ""): Uint8Array {
  const bounds = "0 0 792 612";
  const c = CHECKS;
  const spread = (page: string, items: string) =>
    XML +
    `<idPkg:Spread ${NS}>\n<Spread Self="${page}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
    `<Page Self="${page}" Name="${page}" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="um"/>\n` +
    items +
    `\n</Spread>\n</idPkg:Spread>`;
  const designmap =
    XML +
    `<?aid style="50" type="document" readerVersion="6.0" featureSet="257" product="20.0(32)"?>\n` +
    `<Document ${NS} Self="d" StoryList="${c.story}" Name="checks.indd" ${attributes}>\n` +
    `<idPkg:Graphic src="Resources/Graphic.xml"/>\n<idPkg:Fonts src="Resources/Fonts.xml"/>\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n<idPkg:Preferences src="Resources/Preferences.xml"/>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_um.xml"/>\n` +
    `<idPkg:Spread src="Spreads/Spread_${c.page1}.xml"/>\n` +
    `<idPkg:Spread src="Spreads/Spread_${c.page2}.xml"/>\n` +
    `<idPkg:Story src="Stories/Story_${c.story}.xml"/>\n` +
    `<idPkg:BackingStory src="XML/BackingStory.xml"/>\n</Document>`;
  const story =
    XML +
    `<idPkg:Story ${NS}><Story Self="${c.story}">` +
    `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/$ID/[No paragraph style]">` +
    `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" AppliedFont="Inter" PointSize="12">` +
    `<Content>${c.text}</Content></CharacterStyleRange></ParagraphStyleRange>` +
    `</Story></idPkg:Story>`;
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
        `</RootParagraphStyleGroup></idPkg:Styles>`,
    },
    { name: "Resources/Preferences.xml", data: empty("Preferences") },
    {
      name: "MasterSpreads/MasterSpread_um.xml",
      data:
        XML +
        `<idPkg:MasterSpread ${NS}><MasterSpread Self="um" Name="A">` +
        `<Page Self="ump" Name="A" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0"/>` +
        `</MasterSpread></idPkg:MasterSpread>`,
    },
    { name: `Spreads/Spread_${c.page1}.xml`, data: spread(c.page1, "") },
    {
      name: `Spreads/Spread_${c.page2}.xml`,
      data: spread(
        c.page2,
        `<TextFrame Self="${c.frame.id}" Name="${c.frameName}" ParentStory="${c.story}" ContentType="TextType" ItemTransform="1 0 0 1 0 0">` +
          box(72, 72, 200, 300) +
          `</TextFrame>`,
      ),
    },
    { name: `Stories/Story_${c.story}.xml`, data: story },
    {
      name: "XML/BackingStory.xml",
      data: `${XML}<idPkg:BackingStory ${NS}><XmlStory Self="backing"/></idPkg:BackingStory>`,
    },
  ]);
}

/** Inter's bytes (the app's own copy). */
export function interBytes(): Uint8Array {
  return new Uint8Array(
    readFileSync(join(import.meta.dir, "../../../public/fonts/Inter.ttf")),
  );
}

/** Register Inter, so the story lays out (and can run over). */
export async function withInter(h: PanelHarness<unknown>): Promise<void> {
  const inter = interBytes();
  await h.act(() => h.client.registerFont("Inter", inter));
}

/** The insert that runs the story over its frame on page 2. */
export const OVERSET: Mutation = {
  op: "insertText",
  args: { storyId: CHECKS.story, offset: 0, text: "word ".repeat(150) },
} as never;
