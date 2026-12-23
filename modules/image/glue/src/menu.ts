/**
 * paged.image — the menu bar entries.
 *
 * One `Image` menu, which the shell keeps under Plugins ▸ Image and opens
 * directly while an image is being edited. Its top level is the command
 * order of the Direct Layout brief (editor ADR 1248, §08.12): the way
 * out first (Back to frame, Commit image edits, Image history), then
 * Adjust… and Auto-enhance, the image's structure (Layers, Selection),
 * its geometry (Transform pixels, Size and crop, Rotate and flip), its
 * paint (Filters, Brushes and fill, Paths and type, Generate), its
 * workspace (Color mode and proof, Image guides and rulers; Slices,
 * notes and counts) and Export image last.
 *
 * The image's verbs that once sat in the host's menus live here too:
 * Edit ▸ Free transform, Puppet warp… and Content-aware scale… are
 * Transform pixels, the selection-to-path pair is Selection, Content-
 * aware fill… is Brushes and fill, and View's image guides, rulers,
 * slices, notes and counts are the image's own (Clear image guides
 * clears the image's, never the page's). Every moved row names the path
 * it had (`formerPaths`), so search and the menu's history still find it.
 *
 * The rows marked `IN_IMAGE` act on the image being edited and show only
 * while it is: Back to frame (on a host that can leave a context from a
 * command; editor ADR 207's amendment offers no row that does nothing),
 * the workspace's guides, rulers, slices, notes and counts.
 *
 * THREE COMMANDS ARE DELIBERATELY ABSENT, and the reasons differ:
 *
 *   · `undo` / `redo` — the host owns `Edit ▸ Undo`. A second undo in a
 *     second menu, operating on a DIFFERENT stack (the image session's,
 *     not the document's), is the most dangerous kind of duplicate: it
 *     looks like the thing you know and destroys something else. It
 *     stays on its panel, where the stack it belongs to is visible.
 *   · `claimTiles` — "serve image tiles to the renderer" is plumbing the
 *     compositor calls, not a verb a person performs.
 */

import type {
  BundleHost,
  CommandContribution,
  Disposable,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { IMAGE_MENU_ROWS as ENTRIES, IN_IMAGE } from "./menu-rows";

// The paths stay English: they are the entries' identities (the host's
// Edit menu among them). Each segment this bundle creates is a message
// under "menu", which the shell shows through its menu labels.
defineMessages("menu", {
  Image: "Image",
  History: "History",
  "New snapshot": "New snapshot",
  "History options…": "History options…",
  Presets: "Presets",
  "Preset manager…": "Preset manager…",
  "Open image panel": "Open image panel",
  "Adjust…": "Adjust…",
  "Auto-enhance": "Auto-enhance",
  "Bake adjustments into layer": "Bake adjustments into layer",
  "Rotate 90° clockwise": "Rotate 90° clockwise",
  "Rotate 90° counter-clockwise": "Rotate 90° counter-clockwise",
  "Rotate 180°": "Rotate 180°",
  "Flip horizontal": "Flip horizontal",
  "Flip vertical": "Flip vertical",
  Layer: "Layer",
  Add: "Add",
  "Add mask (reveal all)": "Add mask (reveal all)",
  "Add mask (hide all)": "Add mask (hide all)",
  "Convert to smart object": "Convert to smart object",
  "Smart objects": "Smart objects",
  "Edit contents": "Edit contents",
  "Save and close contents": "Save and close contents",
  "Close contents without saving": "Close contents without saving",
  "Transform…": "Transform…",
  "Replace contents…": "Replace contents…",
  "Relink to file…": "Relink to file…",
  "Embed linked": "Embed linked",
  "Update from file…": "Update from file…",
  "Export contents…": "Export contents…",
  "Place selected page items": "Place selected page items",
  "Place layers as frames": "Place layers as frames",
  "Convert for smart filters": "Convert for smart filters",
  "Gaussian blur…": "Gaussian blur…",
  Selection: "Selection",
  "Select all": "Select all",
  Deselect: "Deselect",
  Invert: "Invert",
  "Feather…": "Feather…",
  "From luminosity channel": "From luminosity channel",
  Fill: "Fill",
  "Gradient…": "Gradient…",
  "Noise…": "Noise…",
  "Content-aware": "Content-aware",
  "Foreground color": "Foreground color",
  "Define pattern": "Define pattern",
  Pattern: "Pattern",
  Filter: "Filter",
  "Shape blur": "Shape blur",
  "Apply crop": "Apply crop",
  "Free transform": "Free transform",
  // WP5.6 — Edit ▸ Transform, the warps and the Perspective Crop.
  Transform: "Transform",
  "Free distort": "Free distort",
  Perspective: "Perspective",
  "Warp…": "Warp…",
  "Puppet warp…": "Puppet warp…",
  "Content-aware scale…": "Content-aware scale…",
  "Liquify…": "Liquify…",
  "Apply perspective crop": "Apply perspective crop",
  "Set type": "Set type",
  "Warp text…": "Warp text…",
  "Rasterize type layer": "Rasterize type layer",
  "Paint text into layer": "Paint text into layer",
  "Load brush library (.abr)…": "Load brush library (.abr)…",
  "Commit edits to the document": "Commit edits to the document",
  File: "File",
  "Apply adjustments to the file": "Apply adjustments to the file",
  "Save the adjusted file": "Save the adjusted file",
  "Export as…": "Export as…",
  "Selection to path": "Selection to path",
  "Path to selection": "Path to selection",
  "Add noise…": "Add noise…",
  Adjust: "Adjust",
  "Arbitrary…": "Arbitrary…",
  Average: "Average",
  "Bas relief…": "Bas relief…",
  Blur: "Blur",
  "Box blur…": "Box blur…",
  "Color halftone…": "Color halftone…",
  "Crosshatch…": "Crosshatch…",
  "Despeckle…": "Despeckle…",
  "Dust & scratches…": "Dust & scratches…",
  "Emboss…": "Emboss…",
  "Film grain…": "Film grain…",
  "Filter Gallery": "Filter Gallery",
  "Find edges…": "Find edges…",
  "Glass…": "Glass…",
  "Glowing edges…": "Glowing edges…",
  "Gradient map…": "Gradient map…",
  "High pass…": "High pass…",
  "Image rotation": "Image rotation",
  "Image size…": "Image size…",
  "New image…": "New image…",
  Insert: "Insert",
  "Documents and embeds": "Documents and embeds",
  Mode: "Mode",
  "8 bits per channel": "8 bits per channel",
  "16 bits per channel": "16 bits per channel",
  Greyscale: "Greyscale",
  "RGB color": "RGB color",
  "CMYK color": "CMYK color",
  "Lab color": "Lab color",
  "Indexed color…": "Indexed color…",
  Multichannel: "Multichannel",
  "32 bits per channel": "32 bits per channel",
  Proof: "Proof",
  "Proof colors": "Proof colors",
  "Gamut warning": "Gamut warning",
  "Working CMYK": "Working CMYK",
  "Working grey": "Working grey",
  "Lens blur…": "Lens blur…",
  "Maximum…": "Maximum…",
  "Median…": "Median…",
  "Minimum…": "Minimum…",
  "Mosaic…": "Mosaic…",
  "Motion blur…": "Motion blur…",
  Noise: "Noise",
  "Offset…": "Offset…",
  Other: "Other",
  "Paint daubs…": "Paint daubs…",
  "Photocopy…": "Photocopy…",
  Pixelate: "Pixelate",
  "Poster edges…": "Poster edges…",
  "Radial blur…": "Radial blur…",
  "Reduce noise…": "Reduce noise…",
  "Selective color…": "Selective color…",
  Sharpen: "Sharpen",
  "Smart sharpen…": "Smart sharpen…",
  "Spatter…": "Spatter…",
  "Stained glass…": "Stained glass…",
  Stylize: "Stylize",
  "Surface blur…": "Surface blur…",
  "Texturizer…": "Texturizer…",
  "Trim…": "Trim…",
  "New fill layer": "New fill layer",
  "Solid color…": "Solid color…",
  "Pattern…": "Pattern…",
  "New adjustment layer": "New adjustment layer",
  "Brightness–contrast…": "Brightness–contrast…",
  "Levels…": "Levels…",
  "Curves…": "Curves…",
  "Exposure…": "Exposure…",
  "Vibrance…": "Vibrance…",
  "Hue–saturation…": "Hue–saturation…",
  "Color balance…": "Color balance…",
  "Black & white…": "Black & white…",
  "Photo filter…": "Photo filter…",
  "Channel mixer…": "Channel mixer…",
  "Color lookup…": "Color lookup…",
  "Posterize…": "Posterize…",
  "Threshold…": "Threshold…",
  "Layer style": "Layer style",
  "Blending options…": "Blending options…",
  "Bevel and emboss…": "Bevel and emboss…",
  "Stroke…": "Stroke…",
  "Inner shadow…": "Inner shadow…",
  "Inner glow…": "Inner glow…",
  "Satin…": "Satin…",
  "Color overlay…": "Color overlay…",
  "Gradient overlay…": "Gradient overlay…",
  "Pattern overlay…": "Pattern overlay…",
  "Outer glow…": "Outer glow…",
  "Drop shadow…": "Drop shadow…",
  "Copy layer style": "Copy layer style",
  "Paste layer style": "Paste layer style",
  "Clear layer style": "Clear layer style",
  "Global light…": "Global light…",
  "Hide all effects": "Hide all effects",
  "Scale effects…": "Scale effects…",
  Rasterize: "Rasterize",
  New: "New",
  "Layer via copy": "Layer via copy",
  "Layer via cut": "Layer via cut",
  "Merge down": "Merge down",
  "Merge visible": "Merge visible",
  "Merge group": "Merge group",
  "Stamp visible": "Stamp visible",
  "Flatten image": "Flatten image",
  Align: "Align",
  "Left edges": "Left edges",
  "Horizontal centres": "Horizontal centres",
  "Right edges": "Right edges",
  "Top edges": "Top edges",
  "Vertical centres": "Vertical centres",
  "Bottom edges": "Bottom edges",
  Distribute: "Distribute",
  "Link with layer below": "Link with layer below",
  Unlink: "Unlink",
  "Layer comps": "Layer comps",
  "New layer comp": "New layer comp",
  Brush: "Brush",
  "Brush settings": "Brush settings",
  "Brush presets": "Brush presets",
  "Define brush preset…": "Define brush preset…",
  "Import brush presets…": "Import brush presets…",
  "Export brush presets (.abr)…": "Export brush presets (.abr)…",
  "Export brush presets (.json)…": "Export brush presets (.json)…",
  "Lock transparent pixels": "Lock transparent pixels",
  "Color range…": "Color range…",
  "Select and mask…": "Select and mask…",
  "Quick mask": "Quick mask",
  Grow: "Grow",
  Similar: "Similar",
  "Select subject": "Select subject",
  "Select sky": "Select sky",
  Colorize: "Colorize",
  Generate: "Generate",
  "Generate image…": "Generate image…",
  "Generative expand…": "Generative expand…",
  "Generative fill…": "Generative fill…",
  "JPEG artifact removal": "JPEG artifact removal",
  "Neural filters": "Neural filters",
  "Remove background": "Remove background",
  "Remove selection": "Remove selection",
  "Skin smoothing": "Skin smoothing",
  "Sky replacement": "Sky replacement",
  "Super zoom": "Super zoom",
  "Focus area…": "Focus area…",
  "Save selection": "Save selection",
  "Load selection…": "Load selection…",
  "Make work path": "Make work path",
  "Vector mask": "Vector mask",
  "Reveal all": "Reveal all",
  "Hide all": "Hide all",
  "Current path": "Current path",
  Delete: "Delete",
  "Enable or disable": "Enable or disable",
  Paths: "Paths",
  "Fill path": "Fill path",
  "Stroke path": "Stroke path",
  "Save work path": "Save work path",
  "Content-aware fill…": "Content-aware fill…",
  "Clone source": "Clone source",
  // WP5.2
  "Halftone pattern…": "Halftone pattern…",
  "Accented edges…": "Accented edges…",
  "Angled strokes…": "Angled strokes…",
  "Blur gallery": "Blur gallery",
  "Chalk & charcoal…": "Chalk & charcoal…",
  "Charcoal…": "Charcoal…",
  "Chrome…": "Chrome…",
  "Clouds…": "Clouds…",
  "Colored pencil…": "Colored pencil…",
  "Conté crayon…": "Conté crayon…",
  "Craquelure…": "Craquelure…",
  "Crystallize…": "Crystallize…",
  "Cutout…": "Cutout…",
  "Dark strokes…": "Dark strokes…",
  Desaturate: "Desaturate",
  "Develop…": "Develop…",
  "Difference clouds…": "Difference clouds…",
  "Diffuse glow…": "Diffuse glow…",
  "Displace…": "Displace…",
  Distort: "Distort",
  "Dry brush…": "Dry brush…",
  Equalize: "Equalize",
  "Extrude…": "Extrude…",
  Facet: "Facet",
  "Fibers…": "Fibers…",
  "Field blur…": "Field blur…",
  "Filter gallery…": "Filter gallery…",
  "Fresco…": "Fresco…",
  "Grain…": "Grain…",
  "Graphic pen…": "Graphic pen…",
  "HDR toning…": "HDR toning…",
  "Ink outlines…": "Ink outlines…",
  "Iris blur…": "Iris blur…",
  "Lens flare…": "Lens flare…",
  "Lighting effects…": "Lighting effects…",
  "Match color…": "Match color…",
  "Mezzotint…": "Mezzotint…",
  "Mosaic tiles…": "Mosaic tiles…",
  "Neon glow…": "Neon glow…",
  "Note paper…": "Note paper…",
  "Ocean ripple…": "Ocean ripple…",
  "Palette knife…": "Palette knife…",
  "Patchwork…": "Patchwork…",
  "Path blur…": "Path blur…",
  "Plaster…": "Plaster…",
  "Plastic wrap…": "Plastic wrap…",
  "Pointillize…": "Pointillize…",
  "Polar coordinates…": "Polar coordinates…",
  Render: "Render",
  "Replace color…": "Replace color…",
  "Reticulation…": "Reticulation…",
  "Ripple…": "Ripple…",
  "Rough pastels…": "Rough pastels…",
  "Shadows–highlights…": "Shadows–highlights…",
  "Shear…": "Shear…",
  "Smudge stick…": "Smudge stick…",
  Solarize: "Solarize",
  "Spin blur…": "Spin blur…",
  "Sponge…": "Sponge…",
  "Sprayed strokes…": "Sprayed strokes…",
  "Stamp…": "Stamp…",
  "Sumi-e…": "Sumi-e…",
  "Tiles…": "Tiles…",
  "Tilt-shift…": "Tilt-shift…",
  "Torn edges…": "Torn edges…",
  "Trace contour…": "Trace contour…",
  "Underpainting…": "Underpainting…",
  "Water paper…": "Water paper…",
  "Watercolor…": "Watercolor…",
  "Wind…": "Wind…",
  "ZigZag…": "ZigZag…",
  // The Direct Layout routes (editor ADR 1248). The former segments above
  // stay: search reads a row's old path through them.
  "Back to frame": "Back to frame",
  "Commit image edits": "Commit image edits",
  "Image history": "Image history",
  Layers: "Layers",
  "Transform pixels": "Transform pixels",
  "Size and crop": "Size and crop",
  "Rotate and flip": "Rotate and flip",
  Filters: "Filters",
  "Brushes and fill": "Brushes and fill",
  "Paths and type": "Paths and type",
  "Color mode and proof": "Color mode and proof",
  "Image guides and rulers": "Image guides and rulers",
  "Show image guides": "Show image guides",
  "Lock image guides": "Lock image guides",
  "Snap to image guides": "Snap to image guides",
  "Clear image guides": "Clear image guides",
  "New image guide…": "New image guide…",
  "Clear image ruler": "Clear image ruler",
  "Ruler units": "Ruler units",
  "Slices, notes and counts": "Slices, notes and counts",
  "Export image": "Export image",
});

const C = "media.paged.image.command";

const CMD = defineMessages("image.command", {
  backToFrame: "Back to frame",
  backToFramePending:
    "Your unsaved pixel edits are committed to the picture, as one step of the document's history.",
});

/** Register every entry and the menu's own command, Back to frame,
 *  through `command` (activate.ts's, which gives it its typed twin); one
 *  Disposable drops them all. */
export function contributeMenu(
  host: BundleHost,
  command: (c: CommandContribution) => Disposable,
  /** The image session: does it hold pixel edits not yet handed to the
   *  document? */
  session?: { state(): { uncommitted: boolean } },
): Disposable {
  const handles: Disposable[] = [];
  // Back to frame (editor ADR 1248): leave the image for the frame that
  // holds it. The context's exit hands pending pixels to the document
  // (`exitPolicy: "commit-if-safe"`, `onExit` commits), so nothing is
  // lost. With edits pending it says so first and lets the user stay (the
  // Direct Layout brief's 08.12): the host asks, with what leaving does
  // to them, and Cancel keeps the image, its layers and its unsaved
  // pixels. It answers whether a context was left: `false` when the image
  // is not being edited, the user stayed, or the host cannot leave from a
  // command, and such a host is offered no row.
  handles.push(
    command({
      id: `${C}.backToFrame`,
      title: t(CMD.backToFrame),
      category: "Image",
      handler: () =>
        host.shell.exitEditContext(
          session?.state().uncommitted
            ? { commit: true, pending: t(CMD.backToFramePending) }
            : { commit: true },
        ),
    }),
  );
  const canLeave = host.supports("shell.exitEditContext@1");
  let order = 0;
  for (const [path, suffix, group, formerPaths, where] of ENTRIES) {
    order += 10;
    if (suffix === "backToFrame" && !canLeave) continue;
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order,
        formerPaths,
        ...(where === IN_IMAGE
          ? { scope: { editContext: "rasterImage" } }
          : {}),
      }),
    );
  }
  // A new image is an item on the page: beside the other modules' inserts,
  // and not in the image's own menu (the brief's eighteen rows).
  handles.push(
    host.contribute.menu({
      path: "Insert/Documents and embeds/New image…",
      command: `${C}.newImage`,
      group: "content",
      order: 53,
    }),
  );
  host.log.info(`contributed ${handles.length} menu entries`);
  return {
    dispose() {
      for (const h of handles) h.dispose();
      handles.length = 0;
    },
  };
}

/** Exported for the bundle's own test. */
export const MENU_ENTRIES = ENTRIES;
export const MENU_COMMAND_PREFIX = C;
