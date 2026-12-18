/**
 * paged.doc — the menu bar entries.
 *
 * One command, one entry — and it goes in the host's Insert menu (Insert ▸
 * Documents and embeds ▸ Word document…; it was Object ▸ Insert Word
 * document…, editor ADR 1248) rather than a top-level `Doc` menu, because a
 * menu bar with a top level holding a single item is worse than no top level
 * at all. The module's directory, Plugins ▸ Documents, holds its panels.
 *
 * Registered through `contribute.menu()`; the old path stays a search
 * alias, "Doc" and "Word" two words search finds it by.
 *
 * WHY paged.doc CONTRIBUTES NO MENU OF ITS OWN. A DOCX lowers to real
 * text frames and real stories, so once a document is placed the verbs
 * that apply to it are the HOST's — Type, Edit, and the story tools —
 * not a parallel set. That is the same reason the contract's `mode`
 * defaults to "augment": doc is the plugin that disproves replace-only.
 * */

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

const C = "media.paged.doc.command";

/** `[path, command suffix, group, order, formerPaths]`: Word document…
 *  last among Insert ▸ Documents and embeds, in the host's content
 *  section. */
const ENTRIES: [
  path: string,
  suffix: string,
  group: string,
  order: number,
  formerPaths?: readonly string[],
][] = [
  [
    "Insert/Documents and embeds/Word document…",
    "placeDoc",
    "content",
    52,
    ["Object/Insert Word document…"],
  ],
];

/** Register every entry; one Disposable drops them all. */
export function contributeMenu(host: BundleHost): Disposable {
  const handles: Disposable[] = [];
  for (const [path, suffix, group, order, formerPaths] of ENTRIES) {
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order,
        formerPaths,
        aliases: ["Doc", "Word"],
      }),
    );
  }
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
