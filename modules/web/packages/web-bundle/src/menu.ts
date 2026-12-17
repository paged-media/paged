/**
 * paged.web — the menu bar entries.
 *
 * A top-level `Web` menu for the render/flow/bake verbs, plus the insert verb in the host's `Object` menu where minting a page item lives.
 *
 * Registered through `contribute.menu()`. `Object ▸ Insert web frame`
 * is the path the host once curated for this bundle, so the item stays
 * where the user already found it.
 * */

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

const C = "media.paged.web.command";

/** `[path, command suffix, group]`. */
const ENTRIES: [path: string, suffix: string, group: string][] = [
  ["Web/Render frame", "renderWebFrame", "render"],
  ["Web/Render flow across frames", "renderWebFlow", "render"],
  ["Web/Thread flow into frames", "threadWebFlow", "flow"],
  ["Web/Thread into named flow…", "threadWebFlowNamed", "flow"],
  ["Web/Unthread flow", "unthreadWebFlow", "flow-off"],
  ["Web/Bake to document", "bakeWebFrame", "bake"],
];

/** The menu segments this bundle creates, for the shell's `menuLabel`:
 *  a path is an identity and stays English; the shell shows each segment
 *  in the editor's language. */
defineMessages("menu", {
  Web: "Web",
  "Insert web frame": "Insert web frame",
  // The Direct Layout route (editor ADR 1248); the former segment above
  // stays, search reads the row's old path through it.
  "Documents and embeds": "Documents and embeds",
  "Web frame": "Web frame",
  "Render frame": "Render frame",
  "Render flow across frames": "Render flow across frames",
  "Thread flow into frames": "Thread flow into frames",
  "Thread into named flow…": "Thread into named flow…",
  "Unthread flow": "Unthread flow",
  "Bake to document": "Bake to document",
});

/** The rows in the host's own menus, `[path, command suffix, group, order,
 *  formerPaths]`: Web frame after Spreadsheet… in Insert ▸ Documents and
 *  embeds (editor ADR 1248; the design brief's chapter 33),
 *  in the host's content section; the row names the path it had. */
const HOST_MENU_ROWS: [
  path: string,
  suffix: string,
  group: string,
  order: number,
  formerPaths?: readonly string[],
][] = [
  [
    "Insert/Documents and embeds/Web frame",
    "insertWebFrame",
    "content",
    51,
    ["Object/Insert web frame"],
  ],
];

/** Register every entry; one Disposable drops them all. */
export function contributeMenu(host: BundleHost): Disposable {
  const handles: Disposable[] = [];
  const perGroup = new Map<string, number>();
  for (const [path, suffix, group] of ENTRIES) {
    const n = (perGroup.get(group) ?? 0) + 1;
    perGroup.set(group, n);
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order: n * 10,
      }),
    );
  }
  for (const [path, suffix, group, order, formerPaths] of HOST_MENU_ROWS) {
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order,
        formerPaths,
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

/** Exported for the bundle's own test: every row, `[path, command suffix,
 *  group]`, the host menus' last. */
export const MENU_ENTRIES: readonly (readonly [
  path: string,
  suffix: string,
  group: string,
])[] = [
  ...ENTRIES,
  ...HOST_MENU_ROWS.map(
    ([path, suffix, group]) => [path, suffix, group] as const,
  ),
];
export const HOST_MENU_ENTRIES = HOST_MENU_ROWS;
export const MENU_COMMAND_PREFIX = C;
