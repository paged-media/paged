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

// Authors links-fonts.idml, the template of the link and font report cases
// (engine ADR 1333): text in Lora (served by the case's `Document fonts/`),
// in Open Sans (installed) and in a font nobody has, and eight pictures
// linked by paths of another machine; seven of the files are in Links/, the
// eighth (gone.png) is not. Run in this folder:
//
//   paged script author.js --no-system-fonts
//
// Links/ holds a drawing of paged's own, rendered and exported: photo.png
// (`paged render art.paged --dpi 36`), photo.jpg, photo.tif and photo.psd
// (that PNG converted), art.pdf (`paged export art.paged --format pdf`),
// art.ai (the same PDF) and art.eps (a PostScript drawing written by hand).
const doc = paged.create({ size: "a4" });
const pid = JSON.parse(paged.pages())[0].selfId;
function text(bounds, content, family, style) {
  paged.insertTextFrame(pid, bounds);
  const stories = JSON.parse(paged.stories());
  const sid = stories[stories.length - 1].selfId;
  paged.insertText(sid, 0, content);
  const range = "storyRange:" + sid + "@0.." + content.length;
  paged.set(range, "characterFontFamily", family);
  paged.set(range, "characterFontStyle", style);
  paged.set(range, "characterFontSize", 18);
}
text([60, 60, 110, 535], "Set in Lora, from Document fonts", "Lora", "Regular");
text([120, 60, 170, 535], "Set in Open Sans", "Open Sans", "Regular");
text([180, 60, 230, 535], "Set in a font nobody has", "Paged Missing Sans", "Bold");
function picture(bounds, uri) {
  const f = paged.insertFrame(pid, bounds);
  if (!paged.placeImage(f, uri, "FillProportionally")) throw new Error(uri);
}
[
  "photo.png",
  "photo.jpg",
  "photo.tif",
  "photo.psd",
  "art.eps",
  "art.ai",
  "art.pdf",
  "gone.png",
].forEach((name, i) => {
  const top = 250 + Math.floor(i / 2) * 140;
  const left = i % 2 === 0 ? 60 : 305;
  picture([top, left, top + 120, left + 230], "file:/jobs/templates/Links/" + name);
});
doc.save("/links-fonts.idml");
