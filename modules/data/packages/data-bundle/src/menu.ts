/**
 * paged.data — the menu bar entries.
 *
 * A top-level `Data` menu — which the host already opened, holding three panel-raising rows, so these MERGE into it rather than minting a second data menu.
 *
 * Registered through `contribute.menu()` (plugin-api 0.2.33). Before it
 * there was no menu door at all, so every verb here lived behind Cmd+K
 * and nowhere else.
 *
 * The host's Data menu already raises the three main panels by their
 * names ("Data sources…", "Bindings…", "Dataset preview…"), so this
 * table adds no second row for them; the menu registry keys on the
 * path, and two rows reading "Sources…" and "Data sources…" for the
 * same panel would only confuse. The command titles carry the same
 * panel names, so the palette and the menu agree.
 *
 * `lowerBinding` reads as "Place bindings on the page" rather than
 * "Resolve + lower bindings to the document": lower is compiler
 * vocabulary for the step a designer thinks of as placing.
 * */

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

const C = "media.paged.data.command";

/** `[path, command suffix, group, formerPaths]`. */
const ENTRIES: [
  path: string,
  suffix: string,
  group: string,
  formerPaths?: readonly string[],
][] = [
  // The data workspace's first steps (editor ADR 1245): Connect source,
  // Choose records. Data query… took the place of Dataset preview… (its
  // preview grid shows the records), so the old address finds it.
  ["Data/Data sources…", "importData", "panel"],
  ["Data/Data query…", "editQuery", "panel", ["Data/Dataset preview…"]],
  ["Data/Refresh from sources", "resolveBindings", "resolve"],
  ["Data/Place bindings on the page", "lowerBinding", "resolve"],
  ["Data/Merge records into the document", "mergeRecords", "resolve"],
  ["Data/Repeat the selected group with data…", "repeatWithData", "resolve"],
  ["Data/Capture current values as a data set", "captureDataSet", "dataset"],
  ["Data/Apply a data set…", "applyDataSet", "dataset"],
];

/** The rows in the host's own menus, `[path, command suffix, group, order,
 *  formerPaths]`: Data binding… in Insert ▸ Fields and data (it was Object ▸
 *  Insert data binding…, where the host once curated it; paged.data owns it) (editor ADR 1248; the design brief's chapter 33),
 *  in the host's content section; the row names the path it had. */
const HOST_MENU_ROWS: [
  path: string,
  suffix: string,
  group: string,
  order: number,
  formerPaths?: readonly string[],
][] = [
  [
    "Insert/Fields and data/Data binding…",
    "defineBinding",
    "content",
    42,
    ["Object/Insert data binding…"],
  ],
];

/** Register every entry; one Disposable drops them all. */
export function contributeMenu(host: BundleHost): Disposable {
  const handles: Disposable[] = [];
  const perGroup = new Map<string, number>();
  for (const [path, suffix, group, formerPaths] of ENTRIES) {
    const n = (perGroup.get(group) ?? 0) + 1;
    perGroup.set(group, n);
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order: n * 10,
        ...(formerPaths ? { formerPaths } : {}),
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
  ...ENTRIES.map(([path, suffix, group]) => [path, suffix, group] as const),
  ...HOST_MENU_ROWS.map(
    ([path, suffix, group]) => [path, suffix, group] as const,
  ),
];
export const HOST_MENU_ENTRIES = HOST_MENU_ROWS;
export const MENU_COMMAND_PREFIX = C;
