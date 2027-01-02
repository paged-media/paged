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

// The editor's presets (docs/composable-editor.md §5.4): named profiles a
// host or a URL starts from. `full` is the editor as it is; `solo:<name>`
// is each solo profile (ADR 213) expressed as a profile. Until the app
// applies profiles (plan task A4) the solo presets are derived from
// `SOLO_PROFILES`, so the two cannot drift; A4 moves the data here.

import {
  ALWAYS_IN_PALETTE,
  BUNDLES_ENTRY,
  MULTIPLE_DOCUMENTS_FEATURE,
  type EditorProfile,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import {
  SHEET_ON_A_PAGE,
  SOLO_PROFILES,
  type SoloProfile,
} from "../solo/profiles";
import { SHEET_APPLICATION } from "../solo/sheet";

const M = defineMessages("app.profilesPresets", {
  fillIn: "Fill in",
  fillInBlurb: "Fill in the template's fields",
  form: "Form",
  formBlurb: "Fill in the template's fields in a form, with a preview",
  view: "View",
  anonymousEmbed: "Anonymous embed",
  anonymousEmbedBlurb:
    "Edit the publication without an account: no picture editor or assistant",
  constrainedTemplate: "Constrained template",
  constrainedTemplateBlurb:
    "Fill in a template's fields and pictures, as its author allows",
});

/** A solo profile as a preset. Field for field what `main.tsx` filters by. */
export function soloPreset(profile: SoloProfile): EditorProfile {
  return {
    extends: "full",
    title: profile.title,
    // Getters: the presets are built when the module loads, the words are
    // read when a profile resolves, in the editor's locale.
    get blurb() {
      return profile.blurb;
    },
    bundles: [profile.bundleId, ...(profile.alsoBundles ?? [])],
    panels: [...profile.panelIds],
    modes: [
      {
        id: "design",
        title: profile.title,
        get blurb() {
          return profile.blurb;
        },
        slots: profile.slots,
        paletteSuggestions: [...profile.paletteSuggestions],
        menus: ["*"],
      },
    ],
    regions: {
      // The navigation tools, the profile's host tools, then whatever the
      // one bundle contributes: its own tools, its menu.
      "tool-rail": {
        items: [...ALWAYS_IN_PALETTE, ...profile.toolIds, BUNDLES_ENTRY],
      },
      menubar: { items: [...profile.menuTopLevels, BUNDLES_ENTRY] },
      // One mode: the switcher, and the zoom control it holds, are not rendered.
      "mode-bar": null,
      ...profile.regions,
    },
    ...(profile.canvas ? { canvas: profile.canvas } : {}),
    ...(profile.features ? { features: profile.features } : {}),
    ...(profile.application ? { application: profile.application } : {}),
    documentSizePt: profile.documentSizePt,
    storageScope: `.solo.${profile.bundleId}`,
  };
}

/** `solo:draw` for `paged.draw`, and so on. */
export function soloPresetId(soloName: string): string {
  return `solo:${soloName.replace(/^paged\./, "")}`;
}

/** What an editor that fills in or looks at a document does without: the
 *  canvas's context menu, the rail's inventory of design tools and the
 *  editor's own settings (their button and their key). A host switches one
 *  on again by its id (editor ADR 274, amendment of 2026-12-30). */
const NO_DESIGN_CHROME: NonNullable<EditorProfile["features"]> = {
  "chrome:context-menu": false,
  "chrome:all-tools": false,
  "chrome:settings": false,
  "keybinding:*→paged.settings.open": false,
  // ⌘⇧S, "Save a copy…": where a copy goes is the author's question. ⌘S is
  // the host's save, or a download.
  "keybinding:*→paged.file.saveCopy": false,
};

/** Fill in a template (docs/composable-editor.md §5.4): the canvas and the
 *  template form, a short tool rail, and Undo, Redo and Save; the session
 *  is a filler, so the engine lets it change only what the template
 *  permits. On a phone the canvas fills the screen and the field tapped
 *  on it opens in a sheet below (editor ADR 294). */
const TEMPLATE_FILL: EditorProfile = {
  extends: "full",
  get title() {
    return t(M.fillIn);
  },
  role: "filler",
  panels: ["paged.template.form"],
  modes: [
    {
      id: "fill",
      get title() {
        return t(M.fillIn);
      },
      get blurb() {
        return t(M.fillInBlurb);
      },
      slots: { left: "" },
    },
  ],
  regions: {
    header: {
      items: ["paged.editor.undo", "paged.editor.redo", "paged.file.savePaged"],
    },
    form: { items: ["paged.template.form"] },
    right: null,
    menubar: null,
    "context-toolbar": null,
    "tool-rail": {
      items: [
        "paged.tool.select",
        "paged.tool.type",
        "paged.tool.hand",
        "paged.tool.zoom",
      ],
    },
    left: null,
    "panel-rail": null,
    "mode-bar": null,
    palette: null,
  },
  canvas: { rulers: false, titleBar: false, thumbnails: true },
  features: NO_DESIGN_CHROME,
  compact: "field-sheet",
  storageScope: ".fill",
};

/** Fill in a template through a form (docs/composable-editor.md §5.4): the
 *  form beside a preview that pans and zooms and edits nothing. On a phone
 *  the form comes first and the preview folds away above it (editor ADR
 *  293). The host adds its actions bar. */
const FORM: EditorProfile = {
  extends: "full",
  get title() {
    return t(M.form);
  },
  role: "filler",
  panels: ["paged.template.form"],
  modes: [
    {
      id: "form",
      get title() {
        return t(M.form);
      },
      get blurb() {
        return t(M.formBlurb);
      },
      slots: { left: "" },
    },
  ],
  regions: {
    header: null,
    menubar: null,
    "context-toolbar": null,
    "tool-rail": null,
    left: null,
    right: null,
    "panel-rail": null,
    "mode-bar": null,
    palette: null,
    form: { items: ["paged.template.form"] },
  },
  canvas: { rulers: false, titleBar: false, thumbnails: false, preview: true },
  features: NO_DESIGN_CHROME,
  compact: "form-first",
  storageScope: ".form",
};

/** Look at a document: the canvas and its pages, nothing to change. */
const VIEWER: EditorProfile = {
  extends: "full",
  get title() {
    return t(M.view);
  },
  role: "viewer",
  panels: [],
  modes: [
    {
      id: "view",
      get title() {
        return t(M.view);
      },
      slots: { left: "" },
    },
  ],
  regions: {
    header: null,
    menubar: null,
    "context-toolbar": null,
    "tool-rail": { items: ["paged.tool.hand", "paged.tool.zoom"] },
    left: null,
    right: null,
    "panel-rail": null,
    "mode-bar": null,
    palette: null,
  },
  canvas: { rulers: false, titleBar: false, thumbnails: true },
  features: {
    ...NO_DESIGN_CHROME,
    // Nothing to save, and no button that does.
    "keybinding:*→paged.file.savePaged": false,
  },
  storageScope: ".viewer",
};

/** The bundles that open, keep and export a publication: every editor
 *  that works on one has them. */
const PUBLICATION_BUNDLES = ["media.paged.publish", "media.paged.pdf"];

/** An anonymous embed (the Direct Layout brief's chapter 33, release check
 *  4): a visitor without an account edits the publication in the full
 *  workspace, less what needs an account or a key: the picture editor (its
 *  generative tools run on a model host) and the assistant. What it leaves
 *  out is out of search, the recent commands, the keys and the docks; the
 *  stored workspace is the full editor's, and keeps those panels for when
 *  they are there again. */
const EMBED_ANONYMOUS: EditorProfile = {
  extends: "full",
  get title() {
    return t(M.anonymousEmbed);
  },
  get blurb() {
    return t(M.anonymousEmbedBlurb);
  },
  role: "editor",
  bundles: [
    ...PUBLICATION_BUNDLES,
    "media.paged.draw",
    "media.paged.data",
    "media.paged.doc",
    "media.paged.sheet",
    "media.paged.slide",
    "media.paged.web",
  ],
  features: {
    "command:paged.ai.ask": false,
    "panel:paged.ai-assistant": false,
  },
};

/** A constrained template (the same release check): a filler session in
 *  the full workspace, the menus and search kept, with the publication and
 *  the picture editor only, so a field's text and a slot's picture can be
 *  changed and nothing the template's author locked. Template authoring
 *  (Make text editable) is not offered to a filler. */
const TEMPLATE_CONSTRAINED: EditorProfile = {
  extends: "full",
  get title() {
    return t(M.constrainedTemplate);
  },
  get blurb() {
    return t(M.constrainedTemplateBlurb);
  },
  role: "filler",
  bundles: [...PUBLICATION_BUNDLES, "media.paged.image"],
  features: {
    "command:paged.ai.ask": false,
    "panel:paged.ai-assistant": false,
  },
};

/** A preset that edits one document at a time: every one but the full
 *  editor's, which they extend (editor ADR 1250, decision 8). */
function oneDocument(profile: EditorProfile): EditorProfile {
  // By descriptor: the words are getters, read in the editor's locale when
  // a profile resolves.
  const own = Object.getOwnPropertyDescriptors(profile);
  return Object.defineProperties(
    {},
    {
      ...own,
      features: {
        enumerable: true,
        value: { [MULTIPLE_DOCUMENTS_FEATURE]: false, ...profile.features },
      },
    },
  );
}

function buildPresets(): Record<string, EditorProfile> {
  const presets: Record<string, EditorProfile> = {
    full: { features: { [MULTIPLE_DOCUMENTS_FEATURE]: true } },
    "template-fill": oneDocument(TEMPLATE_FILL),
    form: oneDocument(FORM),
    viewer: oneDocument(VIEWER),
    "embed-anonymous": oneDocument(EMBED_ANONYMOUS),
    "template-constrained": oneDocument(TEMPLATE_CONSTRAINED),
  };
  presets["solo:sheet"] = oneDocument(SHEET_APPLICATION);
  for (const [name, profile] of Object.entries(SOLO_PROFILES)) {
    presets[soloPresetId(name)] = oneDocument(soloPreset(profile));
  }
  return presets;
}

/** Every preset, by id. */
export const PRESETS: Readonly<Record<string, EditorProfile>> = buildPresets();

/** The presets of an editor whose host stores `.paged` files: a workbook
 *  is in one only on a page (editor ADR 1266, decision 6). */
export const PAGED_FILE_PRESETS: typeof PRESETS = {
  ...PRESETS,
  "solo:sheet": oneDocument(soloPreset(SHEET_ON_A_PAGE)),
};
