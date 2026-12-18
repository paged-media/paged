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

// The Properties panel's words.

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.propertiesPanel", {
  frame: "Frame",
  group: "Group",
  objects: "Objects",
  text: "Text",
  image: "Image",
  page: "Page",
  points: "Points",
  shapeSuggestions: "Shape suggestions",
  kwPoints:
    "point, points, anchor, anchors, corner, smooth, align, average, delete, x, y",
  kwShape:
    "suggestion, round corners, smooth, simplify, offset, repeat, mirror, shape",
  properties: "Properties",
  objectCount: "{count, plural, one {# object} other {# objects}}",
  groupCount: "{count, plural, one {# group} other {# groups}}",
  frameCount: "{count, plural, one {# frame} other {# frames}}",
  textSelection: "Text selection",
  oversetTitle:
    "This frame's story does not fit — text continues past the last frame in its chain",
  fitsTitle: "This frame's story fits",
  overset: "overset",
  oversetNo: "overset · no",
  empty: "Select a frame or place a text caret to see its properties.",
  editInPlace: "{type} — double-click to edit in place.",
  noImage:
    "The selection holds no placed image. File ▸ Place… puts one in the selected frame.",
  askAssistant: "Ask the AI Assistant…",
  geometry: "Geometry",
  pages: "Pages",
  size: "Size",
  margins: "Margins",
  columns: "Columns",
  bleed: "Bleed",
  columnsValue: "{count} · gutter {gutter}",
  search: "Search properties",
  clearSearch: "Clear the search",
  noMatch: "No property matches “{query}”.",
  groupFrame: "Frame",
  groupContent: "Content",
  groupText: "Text",
  sectionTransform: "Transform",
  sectionStroke: "Stroke",
  sectionFitting: "Picture",
  sectionSource: "Source facts",
  sectionCharacter: "Character",
  sectionParagraph: "Paragraph",
  sectionOutput: "Output",
  sectionPaths: "Paths",
  kwTransform:
    "position, x, y, width, height, size, rotation, angle, scale, flip, bounds, geometry, opacity, transparency, corner",
  kwStroke:
    "stroke, border, outline, line, weight, thickness, dash, arrow, arrowhead, cap, join, miter, gap",
  kwFitting:
    "fit, fitting, crop, scale image, auto fit, frame fitting, fill frame, center content",
  kwSource:
    "source, image size, pixels, resolution, ppi, effective resolution, color space, link, lock, master",
  kwCharacter:
    "font, typeface, family, size, type size, tracking, letter spacing, kerning, leading, line height, line spacing, style, case, baseline, skew, language",
  kwParagraph:
    "paragraph, alignment, align, justify, indent, space before, space after, drop cap, keep, keep with next, columns, span, hyphenation, rule",
  kwContent: "content, object, settings, plugin",
  kwOutput:
    "output, print, export, nonprinting, non-printing, exclude, overprint, layer visibility, attributes",
  kwPaths: "path, fill rule, even-odd, non-zero, direction, reverse, hole",
  appliesTo: "Applies to {count} of {total}",
  selectThese: "Select these",
  kindTextFrame: "{count, plural, one {# text frame} other {# text frames}}",
  kindImage: "{count, plural, one {# image} other {# images}}",
  kindRectangle: "{count, plural, one {# rectangle} other {# rectangles}}",
  kindEllipse: "{count, plural, one {# ellipse} other {# ellipses}}",
  kindPolygon: "{count, plural, one {# polygon} other {# polygons}}",
  kindLine: "{count, plural, one {# line} other {# lines}}",
  kindGroup: "{count, plural, one {# group} other {# groups}}",
  kindOther: "{count, plural, one {# other object} other {# other objects}}",
  nameTextFrame: "Text frame",
  nameImage: "Image",
  nameRectangle: "Rectangle",
  nameEllipse: "Ellipse",
  namePolygon: "Polygon",
  nameLine: "Line",
  nameGroup: "Group",
  nameOther: "Object",
  showObjects: "Show the objects",
  hideObjects: "Hide the objects",
  selectOnly: "Select only this one",
  relativeHint:
    "Type +=5 mm or *110% in a field to change each object by its own value.",
});
