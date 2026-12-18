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

// PLUGIN MENUS — paged.image (modules/image/glue/src/menu.ts).
//
// Every entry is under the Image menu (folded into Plugins ▸ Image;
// shown as a context menu inside a raster frame), the host's Edit rows
// among them since editor ADR 1248 (Image ▸ Selection ▸
// Selection to path and Path to selection, Image ▸ Brushes and fill ▸
// Content-aware fill…).
//
// THE STATE IS A DOCUMENT WITH NO IMAGE OPEN, deliberately: paged.image's
// kernels are WebGPU-only and this lane's Chromium has no adapter, so an
// image session's pixel work cannot be asserted here (the journeys-gpu lane
// and the bundle's own suite do that). What the menu owes in this state is
// still observable and is pinned per entry: the verbs that need an image
// raise the Image panel, which is where the bundle says what is missing;
// the selection, crop and commit verbs run and change nothing; the brush
// library entry asks for an .abr file.
//
// WHAT EVERY ENTRY OWES, asserted per entry through the real menu bar
// (menu-driver.ts says where an entry shows and how a click is observed):
//
//   · without a document it is GREYED and a click runs nothing (the SDK
//     scopes every plugin entry to "a document is open");
//   · with one it is enabled, and a click runs exactly its command, once,
//     with no payload, and the handler settles without throwing;
//   · what the click then does, where the editor can see it: the panel it
//     raises (`host.shell.openPanel`), the file it asks for
//     (`host.shell.pickFile`, answered "cancelled"), the document it changes
//     (an IDML export digest) and that ONE Undo takes that change back.
//
// What a command does to a richer document than the one set up here is
// the command's own suite (the bundle's unit and headless tests); this file
// is about the menu entry: reachable, gated, wired to its command.
//
// THIS FILE: the sweep, part 3: the rest of the Image menu and the Edit entries (44 entries), every one of them
// an entry that raises the Image panel when no image is open. Tagged
// @nightly: the scheduled run of editor / tests asserts every entry; a push
// runs menus-image.spec.ts, which has one entry of this kind and every entry
// that does something else (editor-tests.yml, "the nightly sweeps"). Three
// files, not one, so the sweep spreads over shards and workers; each is a
// serial group on its own pair of pages, and no entry depends on another.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";

import { clickEntry, expectGreyedAndInert, openMenuPages } from "./menu-driver";

test.describe.serial(
  "plugin menus — paged.image, sweep: the rest",
  { tag: "@nightly" },
  () => {
    let bare: Page;
    let live: Page;
    let close: () => Promise<void>;

    test.beforeAll(async ({ browser }, info) => {
      ({ bare, live, close } = await openMenuPages(browser, info.project.use));
    });
    test.afterAll(async () => {
      await close();
    });

    test("Image/Adjust… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Adjust…");
      await expectGreyedAndInert(bare, "Image/Adjust…");
      const out = await clickEntry(
        live,
        "Image/Adjust…",
        "media.paged.image.command.adjustSelected",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Auto-enhance — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Auto-enhance");
      await expectGreyedAndInert(bare, "Image/Auto-enhance");
      const out = await clickEntry(
        live,
        "Image/Auto-enhance",
        "media.paged.image.command.autoEnhance",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Layers/Bake adjustments into layer — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Layers/Bake adjustments into layer");
      await expectGreyedAndInert(
        bare,
        "Image/Layers/Bake adjustments into layer",
      );
      const out = await clickEntry(
        live,
        "Image/Layers/Bake adjustments into layer",
        "media.paged.image.command.bakeAdjustToLayer",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Rotate and flip/Rotate 90° clockwise — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Rotate and flip/Rotate 90° clockwise");
      await expectGreyedAndInert(
        bare,
        "Image/Rotate and flip/Rotate 90° clockwise",
      );
      const out = await clickEntry(
        live,
        "Image/Rotate and flip/Rotate 90° clockwise",
        "media.paged.image.command.rotateCw",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Rotate and flip/Rotate 90° counter-clockwise — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Rotate and flip/Rotate 90° counter-clockwise");
      await expectGreyedAndInert(
        bare,
        "Image/Rotate and flip/Rotate 90° counter-clockwise",
      );
      const out = await clickEntry(
        live,
        "Image/Rotate and flip/Rotate 90° counter-clockwise",
        "media.paged.image.command.rotateCcw",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Rotate and flip/Rotate 180° — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Rotate and flip/Rotate 180°");
      await expectGreyedAndInert(bare, "Image/Rotate and flip/Rotate 180°");
      const out = await clickEntry(
        live,
        "Image/Rotate and flip/Rotate 180°",
        "media.paged.image.command.rotate180",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Rotate and flip/Flip horizontal — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Rotate and flip/Flip horizontal");
      await expectGreyedAndInert(bare, "Image/Rotate and flip/Flip horizontal");
      const out = await clickEntry(
        live,
        "Image/Rotate and flip/Flip horizontal",
        "media.paged.image.command.flipHorizontal",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Rotate and flip/Flip vertical — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Rotate and flip/Flip vertical");
      await expectGreyedAndInert(bare, "Image/Rotate and flip/Flip vertical");
      const out = await clickEntry(
        live,
        "Image/Rotate and flip/Flip vertical",
        "media.paged.image.command.flipVertical",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Selection/From luminosity channel — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Selection/From luminosity channel");
      await expectGreyedAndInert(
        bare,
        "Image/Selection/From luminosity channel",
      );
      const out = await clickEntry(
        live,
        "Image/Selection/From luminosity channel",
        "media.paged.image.command.channelToSelection",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Brushes and fill/Gradient… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Gradient…");
      await expectGreyedAndInert(bare, "Image/Brushes and fill/Gradient…");
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Gradient…",
        "media.paged.image.command.fillSelection",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Brushes and fill/Noise… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Noise…");
      await expectGreyedAndInert(bare, "Image/Brushes and fill/Noise…");
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Noise…",
        "media.paged.image.command.fillNoise",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Brushes and fill/Content-aware — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Content-aware");
      await expectGreyedAndInert(bare, "Image/Brushes and fill/Content-aware");
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Content-aware",
        "media.paged.image.command.contentAwareFill",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Brushes and fill/Foreground color — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Foreground color");
      await expectGreyedAndInert(
        bare,
        "Image/Brushes and fill/Foreground color",
      );
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Foreground color",
        "media.paged.image.command.fillForeground",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Brushes and fill/Define pattern — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Define pattern");
      await expectGreyedAndInert(bare, "Image/Brushes and fill/Define pattern");
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Define pattern",
        "media.paged.image.command.definePattern",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Brushes and fill/Pattern — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Pattern");
      await expectGreyedAndInert(bare, "Image/Brushes and fill/Pattern");
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Pattern",
        "media.paged.image.command.fillPattern",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Rotate and flip/Arbitrary… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Rotate and flip/Arbitrary…");
      await expectGreyedAndInert(bare, "Image/Rotate and flip/Arbitrary…");
      const out = await clickEntry(
        live,
        "Image/Rotate and flip/Arbitrary…",
        "media.paged.image.command.rotateArbitrary",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image the dialog opens nothing").toBe(
        out.before,
      );
    });

    test("Image/Size and crop/Image size… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Size and crop/Image size…");
      await expectGreyedAndInert(bare, "Image/Size and crop/Image size…");
      const out = await clickEntry(
        live,
        "Image/Size and crop/Image size…",
        "media.paged.image.command.imageSize",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image the dialog opens nothing").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Greyscale — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Greyscale");
      await expectGreyedAndInert(bare, "Image/Color mode and proof/Greyscale");
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Greyscale",
        "media.paged.image.command.modeGray",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/RGB color — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/RGB color");
      await expectGreyedAndInert(bare, "Image/Color mode and proof/RGB color");
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/RGB color",
        "media.paged.image.command.modeRgb",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/CMYK color — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/CMYK color");
      await expectGreyedAndInert(bare, "Image/Color mode and proof/CMYK color");
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/CMYK color",
        "media.paged.image.command.modeCmyk",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Lab color — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Lab color");
      await expectGreyedAndInert(bare, "Image/Color mode and proof/Lab color");
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Lab color",
        "media.paged.image.command.modeLab",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Indexed color… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Indexed color…");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/Indexed color…",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Indexed color…",
        "media.paged.image.command.modeIndexed",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Multichannel — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Multichannel");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/Multichannel",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Multichannel",
        "media.paged.image.command.modeMultichannel",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/8 bits per channel — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/8 bits per channel");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/8 bits per channel",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/8 bits per channel",
        "media.paged.image.command.modeBits8",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/16 bits per channel — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/16 bits per channel");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/16 bits per channel",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/16 bits per channel",
        "media.paged.image.command.modeBits16",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/32 bits per channel — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/32 bits per channel");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/32 bits per channel",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/32 bits per channel",
        "media.paged.image.command.modeBits32",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Proof colors — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Proof colors");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/Proof colors",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Proof colors",
        "media.paged.image.command.proofColors",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Gamut warning — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Gamut warning");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/Gamut warning",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Gamut warning",
        "media.paged.image.command.gamutWarning",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Working CMYK — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Working CMYK");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/Working CMYK",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Working CMYK",
        "media.paged.image.command.proofSetupCmyk",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Color mode and proof/Working grey — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Color mode and proof/Working grey");
      await expectGreyedAndInert(
        bare,
        "Image/Color mode and proof/Working grey",
      );
      const out = await clickEntry(
        live,
        "Image/Color mode and proof/Working grey",
        "media.paged.image.command.proofSetupGray",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image, the document is untouched").toBe(
        out.before,
      );
    });

    test("Image/Size and crop/Trim… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Size and crop/Trim…");
      await expectGreyedAndInert(bare, "Image/Size and crop/Trim…");
      const out = await clickEntry(
        live,
        "Image/Size and crop/Trim…",
        "media.paged.image.command.trim",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "with no image the dialog opens nothing").toBe(
        out.before,
      );
    });

    test("Image/Paths and type/Set type — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Paths and type/Set type");
      await expectGreyedAndInert(bare, "Image/Paths and type/Set type");
      const out = await clickEntry(
        live,
        "Image/Paths and type/Set type",
        "media.paged.image.command.setType",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    // WP5.10 — type layers. Like the Layer menu's verbs each raises the Image
    // panel (Warp text's controls live there); with no image there is no type
    // layer to act on.
    test("Image/Export image/Apply adjustments to the file — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Export image/Apply adjustments to the file");
      await expectGreyedAndInert(
        bare,
        "Image/Export image/Apply adjustments to the file",
      );
      const out = await clickEntry(
        live,
        "Image/Export image/Apply adjustments to the file",
        "media.paged.image.command.applyToFile",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Export image/Save the adjusted file — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Export image/Save the adjusted file");
      await expectGreyedAndInert(
        bare,
        "Image/Export image/Save the adjusted file",
      );
      const out = await clickEntry(
        live,
        "Image/Export image/Save the adjusted file",
        "media.paged.image.command.saveToFile",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Export image/Export as… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Export image/Export as…");
      await expectGreyedAndInert(bare, "Image/Export image/Export as…");
      const out = await clickEntry(
        live,
        "Image/Export image/Export as…",
        "media.paged.image.command.exportAs",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Transform pixels/Free transform — with no image open, raises the Image panel @feat:image.editor.transform-warp", async () => {
      covers("menu:Image/Transform pixels/Free transform");
      covers("command:media.paged.image.command.freeTransform");
      await expectGreyedAndInert(bare, "Image/Transform pixels/Free transform");
      const out = await clickEntry(
        live,
        "Image/Transform pixels/Free transform",
        "media.paged.image.command.freeTransform",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Transform pixels/Free distort — with no image open, raises the Image panel @feat:image.editor.transform-warp", async () => {
      covers("menu:Image/Transform pixels/Free distort");
      covers("command:media.paged.image.command.transformDistort");
      await expectGreyedAndInert(bare, "Image/Transform pixels/Free distort");
      const out = await clickEntry(
        live,
        "Image/Transform pixels/Free distort",
        "media.paged.image.command.transformDistort",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Transform pixels/Perspective — with no image open, raises the Image panel @feat:image.editor.transform-warp", async () => {
      covers("menu:Image/Transform pixels/Perspective");
      covers("command:media.paged.image.command.transformPerspective");
      await expectGreyedAndInert(bare, "Image/Transform pixels/Perspective");
      const out = await clickEntry(
        live,
        "Image/Transform pixels/Perspective",
        "media.paged.image.command.transformPerspective",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Transform pixels/Warp… — with no image open, raises the Image panel @feat:image.editor.transform-warp", async () => {
      covers("menu:Image/Transform pixels/Warp…");
      covers("command:media.paged.image.command.transformWarp");
      await expectGreyedAndInert(bare, "Image/Transform pixels/Warp…");
      const out = await clickEntry(
        live,
        "Image/Transform pixels/Warp…",
        "media.paged.image.command.transformWarp",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Transform pixels/Puppet warp… — with no image open, raises the Image panel @feat:image.editor.transform-warp", async () => {
      covers("menu:Image/Transform pixels/Puppet warp…");
      covers("command:media.paged.image.command.puppetWarp");
      await expectGreyedAndInert(bare, "Image/Transform pixels/Puppet warp…");
      const out = await clickEntry(
        live,
        "Image/Transform pixels/Puppet warp…",
        "media.paged.image.command.puppetWarp",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Transform pixels/Content-aware scale… — with no image open, raises the Image panel @feat:image.editor.transform-warp", async () => {
      covers("menu:Image/Transform pixels/Content-aware scale…");
      covers("command:media.paged.image.command.contentAwareScale");
      await expectGreyedAndInert(
        bare,
        "Image/Transform pixels/Content-aware scale…",
      );
      const out = await clickEntry(
        live,
        "Image/Transform pixels/Content-aware scale…",
        "media.paged.image.command.contentAwareScale",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Selection/Selection to path — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Selection/Selection to path");
      await expectGreyedAndInert(bare, "Image/Selection/Selection to path");
      const out = await clickEntry(
        live,
        "Image/Selection/Selection to path",
        "media.paged.image.command.selectionToPath",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    test("Image/Selection/Path to selection — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Selection/Path to selection");
      await expectGreyedAndInert(bare, "Image/Selection/Path to selection");
      const out = await clickEntry(
        live,
        "Image/Selection/Path to selection",
        "media.paged.image.command.pathToSelection",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });

    // ── the brush engine (WP5.7) ──────────────────────────────────────

    test("Image/Brushes and fill/Content-aware fill… — with no image open, raises the Image panel", async () => {
      covers("menu:Image/Brushes and fill/Content-aware fill…");
      await expectGreyedAndInert(
        bare,
        "Image/Brushes and fill/Content-aware fill…",
      );
      const out = await clickEntry(
        live,
        "Image/Brushes and fill/Content-aware fill…",
        "media.paged.image.command.contentAwareFillWorkspace",
      );
      expect(out.shell).toEqual([
        { door: "openPanel", arg: "media.paged.image.panel.adjustments" },
      ]);
      expect(out.after, "opening a panel leaves the document alone").toBe(
        out.before,
      );
    });
  },
);
