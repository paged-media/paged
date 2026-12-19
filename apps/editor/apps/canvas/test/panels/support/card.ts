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

// A business card for the template studies (Direct Layout 09.76, 14.01,
// 14.02, 14.04, 14.05; engine ADR 1399): the customer's name on a wide
// frame (the front) and a narrow one (the back), a logo, and a picture
// frame holding a 400 × 200 px picture. The text is set in Inter, so it
// lays out once a test registers the face (`withInter`). `fields` are
// written into the frames' labels, as an author would have saved them.

import { escapeXmlAttr } from "@paged-media/helpers";
import { storedZip } from "@paged-media/test-kit";

const NS =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const box = (t: number, l: number, b: number, r: number) =>
  `<PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>` +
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
  `</PathPointArray></GeometryPathType></PathGeometry>`;

const attr = escapeXmlAttr;

/** The ids the card writes. */
export const CARD = {
  page: "cp1",
  front: { kind: "textFrame", id: "cfront" } as const,
  back: { kind: "textFrame", id: "cback" } as const,
  logo: { kind: "rectangle", id: "clogo" } as const,
  photo: { kind: "rectangle", id: "cphoto" } as const,
  frontStory: "sfront",
  backStory: "sback",
  /** `[top, left, bottom, right]` on the page. */
  frontBounds: [100, 40, 118, 460] as const,
  backBounds: [300, 40, 318, 130] as const,
  logoBounds: [500, 40, 560, 160] as const,
  photoBounds: [600, 40, 700, 240] as const,
  /** Twenty-one characters: one line on the front, two on the back. */
  name: "Alexandra Winterbauer",
  sample: "Name",
} as const;

/** The name field as an author defines it for 14.05: one line, at most
 *  40 characters, required, on the front and the back, with two lines on
 *  the back as the approved remedy. */
export const NAME_FIELD = {
  name: "name",
  kind: "text",
  label: "Full name",
  required: true,
  constraints: {
    maxLength: 40,
    maxLines: 1,
    remedies: [{ kind: "lines", lines: 2 }],
  },
  targets: [{ item: "Name back", place: "Back" }],
  place: "Front",
} as const;

/** The picture field for 14.04: zoom from 100 % to 200 %. */
export const PHOTO_FIELD = {
  name: "photo",
  kind: "image",
  label: "Photo",
  constraints: { fit: "fill-proportionally", zoom: { min: 100, max: 200 } },
} as const;

const label = (field: unknown, allow: readonly string[] = []) =>
  field
    ? `<Properties><Label><KeyValuePair Key="x-paged:template" Value="${attr(
        JSON.stringify({
          v: 1,
          data: { field, ...(allow.length ? { allow } : {}) },
        }),
      )}"/></Label>`
    : "<Properties>";

/** The card, with `fields` (by frame: front, photo) in its labels. The
 *  author allows cropping the photo (14.04) unless `photoAllow` says else. */
export function cardIdml(
  fields: {
    front?: unknown;
    photo?: unknown;
    photoAllow?: readonly string[];
  } = {},
): Uint8Array {
  const c = CARD;
  const bounds = "0 0 792 612";
  const frame = (
    self: string,
    name: string,
    story: string,
    b: readonly [number, number, number, number],
    field?: unknown,
  ) =>
    `<TextFrame Self="${self}" Name="${name}" ParentStory="${story}" ContentType="TextType" ItemTransform="1 0 0 1 0 0">` +
    label(field) +
    box(...b) +
    `</Properties></TextFrame>`;
  const rect = (
    self: string,
    name: string,
    b: readonly [number, number, number, number],
    field?: unknown,
  ) =>
    `<Rectangle Self="${self}" Name="${name}" ContentType="GraphicType" ItemTransform="1 0 0 1 0 0">` +
    label(field, fields.photoAllow ?? ["image.crop"]) +
    box(...b) +
    `</Properties></Rectangle>`;
  const spread =
    XML +
    `<idPkg:Spread ${NS}>\n<Spread Self="${c.page}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
    `<Page Self="${c.page}" Name="1" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="um"/>\n` +
    frame(c.front.id, "Name front", c.frontStory, c.frontBounds, fields.front) +
    frame(c.back.id, "Name back", c.backStory, c.backBounds) +
    rect(c.logo.id, "Logo", c.logoBounds) +
    rect(c.photo.id, "Photo", c.photoBounds, fields.photo) +
    `\n</Spread>\n</idPkg:Spread>`;
  const story = (self: string) =>
    XML +
    `<idPkg:Story ${NS}><Story Self="${self}">` +
    `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/$ID/[No paragraph style]">` +
    `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" AppliedFont="Inter" PointSize="12">` +
    `<Content>${c.sample}</Content></CharacterStyleRange></ParagraphStyleRange>` +
    `</Story></idPkg:Story>`;
  const designmap =
    XML +
    `<?aid style="50" type="document" readerVersion="6.0" featureSet="257" product="20.0(32)"?>\n` +
    `<Document ${NS} Self="d" StoryList="${c.frontStory} ${c.backStory}" Name="card.indd">\n` +
    `<idPkg:Graphic src="Resources/Graphic.xml"/>\n<idPkg:Fonts src="Resources/Fonts.xml"/>\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n<idPkg:Preferences src="Resources/Preferences.xml"/>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_um.xml"/>\n` +
    `<idPkg:Spread src="Spreads/Spread_${c.page}.xml"/>\n` +
    `<idPkg:Story src="Stories/Story_${c.frontStory}.xml"/>\n` +
    `<idPkg:Story src="Stories/Story_${c.backStory}.xml"/>\n` +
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
    { name: `Spreads/Spread_${c.page}.xml`, data: spread },
    { name: `Stories/Story_${c.frontStory}.xml`, data: story(c.frontStory) },
    { name: `Stories/Story_${c.backStory}.xml`, data: story(c.backStory) },
    {
      name: "XML/BackingStory.xml",
      data: `${XML}<idPkg:BackingStory ${NS}><XmlStory Self="backing"/></idPkg:BackingStory>`,
    },
  ]);
}
