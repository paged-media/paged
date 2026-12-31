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

// GRAPHIC STYLES (Illustrator): a named look, complete, that objects follow.
// The engine keeps them (engine ADR 1559): the library is in the document's
// label, an object's link names its style, and an object edited directly since
// is still linked and told apart as changed. Redefine takes hold of every
// linked object, changed ones too; Break link is how one keeps its own look.
//
// This file is the commands and the reads the panel shares with them. Every
// command is one engine operation: one undo step, or a notice that says why
// not.

import type {
  BundleHost,
  Disposable,
  ElementId,
  GraphicStyleInfo,
  GraphicStyles,
  ItemAppearance,
  Mutation,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { hostHere, ifNoneOpen } from "../open-document";
import { draw, failed, refused, sayRefused, selected } from "./drawing";

export type { GraphicStyleInfo, ItemAppearance };

const M = defineMessages("draw.graphicStyles", {
  save: "Graphic Styles: Save style from selection",
  apply: "Graphic Styles: Apply style to selection",
  redefine: "Graphic Styles: Redefine style from selection",
  breakLink: "Graphic Styles: Break link (keep the appearance)",
  rename: "Graphic Styles: Rename style",
  delete: "Graphic Styles: Delete style",
  import: "Graphic Styles: Import library…",
  export: "Graphic Styles: Export library…",
  merge: "Graphic Styles: Merge styles",
  saving: "save the graphic style",
  applying: "apply the graphic style",
  redefining: "redefine the graphic style",
  breaking: "break the link to the graphic style",
  renaming: "rename the graphic style",
  deleting: "delete the graphic style",
  importing: "import the graphic styles",
  merging: "merge the graphic styles",
});
export const GRAPHIC_STYLES_COMMAND_CATEGORY = "Graphic Styles";

const C = "media.paged.draw.command";
export const SAVE_GRAPHIC_STYLE_COMMAND_ID = `${C}.saveGraphicStyle`;
export const APPLY_GRAPHIC_STYLE_COMMAND_ID = `${C}.applyGraphicStyle`;
export const REDEFINE_GRAPHIC_STYLE_COMMAND_ID = `${C}.redefineGraphicStyle`;
export const BREAK_GRAPHIC_STYLE_LINK_COMMAND_ID = `${C}.breakGraphicStyleLink`;
export const RENAME_GRAPHIC_STYLE_COMMAND_ID = `${C}.renameGraphicStyle`;
export const DELETE_GRAPHIC_STYLE_COMMAND_ID = `${C}.deleteGraphicStyle`;
export const IMPORT_GRAPHIC_STYLES_COMMAND_ID = `${C}.importGraphicStyles`;
export const EXPORT_GRAPHIC_STYLES_COMMAND_ID = `${C}.exportGraphicStyles`;
export const MERGE_GRAPHIC_STYLES_COMMAND_ID = `${C}.mergeGraphicStyles`;

/** The contributed command ids, in registration order. */
export const GRAPHIC_STYLES_COMMAND_IDS = [
  SAVE_GRAPHIC_STYLE_COMMAND_ID,
  APPLY_GRAPHIC_STYLE_COMMAND_ID,
  REDEFINE_GRAPHIC_STYLE_COMMAND_ID,
  BREAK_GRAPHIC_STYLE_LINK_COMMAND_ID,
  RENAME_GRAPHIC_STYLE_COMMAND_ID,
  DELETE_GRAPHIC_STYLE_COMMAND_ID,
  IMPORT_GRAPHIC_STYLES_COMMAND_ID,
  EXPORT_GRAPHIC_STYLES_COMMAND_ID,
  MERGE_GRAPHIC_STYLES_COMMAND_ID,
];

/** The file name an export suggests. */
export const GRAPHIC_STYLE_FILE_NAME = "graphic-styles.json";

/** The styles of the document; with `file`, those it names, or all, as the
 *  text of a library file too. */
async function read(host: BundleHost, file?: string[]): Promise<GraphicStyles> {
  const query = { kind: "graphicStyles" as const, ...(file ? { file } : {}) };
  const answer = await host.document.lookup(query).catch(ifNoneOpen);
  const found = answer?.kind === "graphicStyles" ? answer.answer : null;
  if (found?.refusal) host.log.warn(found.refusal);
  return found ?? { styles: [] };
}

export const graphicStyles = async (
  host: BundleHost,
): Promise<GraphicStyleInfo[]> => (await read(host)).styles;

/** How items are painted, or every item of the document. */
export async function appearancesOf(
  host: BundleHost,
  items: readonly ElementId[] = [],
): Promise<ItemAppearance[]> {
  const query = { kind: "appearances" as const, items: [...items] };
  const answer = await host.document.lookup(query);
  return answer.kind === "appearances" ? answer.answer : [];
}

/** One operation for the command `label`; what `action` names was refused
 *  when it answers false. */
async function run(
  host: BundleHost,
  label: string,
  action: string,
  mutation: Mutation,
): Promise<boolean> {
  const done = await draw(host, mutation);
  if (done.done) return true;
  sayRefused(host, label, t(action), done.why);
  return false;
}

/** The ids of the styles `work` added to the library. */
async function added(
  host: BundleHost,
  work: () => Promise<boolean>,
): Promise<string[]> {
  const before = new Set((await graphicStyles(host)).map((s) => s.id));
  if (!(await work())) return [];
  const now = await graphicStyles(host);
  return now.map((s) => s.id).filter((id) => !before.has(id));
}

/** The look of the first selected object as a new style, which the selection
 *  then follows; with `link: false` (Direct Layout 24.02, "Save as new") it
 *  keeps the link and the changes it has. Answers the id of the style. */
export async function applySaveGraphicStyle(
  host: BundleHost,
  payload: { name?: unknown; link?: unknown } = {},
): Promise<string | null> {
  host = hostHere(host);
  const items = selected(host, SAVE_GRAPHIC_STYLE_COMMAND_ID);
  const from = items[0];
  if (!from) return null;
  const { name, link } = payload;
  const ids = await added(host, () =>
    run(host, SAVE_GRAPHIC_STYLE_COMMAND_ID, M.saving, {
      op: "saveGraphicStyle",
      args: {
        from,
        ...(typeof name === "string" ? { name } : {}),
        items: link === false ? [] : items,
      },
    }),
  );
  return ids[0] ?? null;
}

/** The selection follows `style`. */
export async function applyGraphicStyleToSelection(
  host: BundleHost,
  style: string,
): Promise<boolean> {
  host = hostHere(host);
  const items = selected(host, APPLY_GRAPHIC_STYLE_COMMAND_ID);
  if (items.length === 0) return false;
  const op = "applyGraphicStyle";
  return run(host, APPLY_GRAPHIC_STYLE_COMMAND_ID, M.applying, {
    op,
    args: { style, items },
  });
}

/** `style`, and with it every object linked to it, takes the look of the
 *  first selected object. */
export async function applyRedefineGraphicStyle(
  host: BundleHost,
  style: string,
): Promise<boolean> {
  host = hostHere(host);
  const [from] = selected(host, REDEFINE_GRAPHIC_STYLE_COMMAND_ID);
  if (!from) return false;
  return run(host, REDEFINE_GRAPHIC_STYLE_COMMAND_ID, M.redefining, {
    op: "redefineGraphicStyle",
    args: { style, from },
  });
}

export async function applyBreakGraphicStyleLink(
  host: BundleHost,
): Promise<boolean> {
  host = hostHere(host);
  const items = selected(host, BREAK_GRAPHIC_STYLE_LINK_COMMAND_ID);
  if (items.length === 0) return false;
  return run(host, BREAK_GRAPHIC_STYLE_LINK_COMMAND_ID, M.breaking, {
    op: "breakGraphicStyleLink",
    args: { items },
  });
}

export const applyRenameGraphicStyle = (
  host: BundleHost,
  style: string,
  name: string,
): Promise<boolean> =>
  run(hostHere(host), RENAME_GRAPHIC_STYLE_COMMAND_ID, M.renaming, {
    op: "renameGraphicStyle",
    args: { style, name },
  });

/** The style goes; what follows it keeps its look. */
export const applyDeleteGraphicStyle = (
  host: BundleHost,
  style: string,
): Promise<boolean> =>
  run(hostHere(host), DELETE_GRAPHIC_STYLE_COMMAND_ID, M.deleting, {
    op: "deleteGraphicStyle",
    args: { style },
  });

/** The styles of the library file `json`, or of the one the user picks, added
 *  to the document; answers their ids. */
export async function importGraphicStyles(
  host: BundleHost,
  json?: string,
): Promise<string[]> {
  host = hostHere(host);
  let text = json;
  if (text === undefined) {
    const files = await host.shell
      .pickFile({ accept: [".json"] })
      .catch(() => []);
    if (files.length === 0) return [];
    text = new TextDecoder().decode(files[0]!.bytes);
  }
  const mutation = {
    op: "importGraphicStyles",
    args: { json: text },
  } satisfies Mutation;
  return added(host, async () => {
    if (json === undefined)
      return run(host, IMPORT_GRAPHIC_STYLES_COMMAND_ID, M.importing, mutation);
    const done = await draw(host, mutation);
    return done.done || failed(done.why);
  });
}

/** The library, or the styles named, as a file; answers its text. */
export async function exportGraphicStyles(
  host: BundleHost,
  ids: readonly string[] = [],
  save = true,
): Promise<string> {
  const text = (await read(host, [...ids])).file ?? "";
  if (save && text !== "")
    await host.shell
      .saveFile({
        suggestedName: GRAPHIC_STYLE_FILE_NAME,
        bytes: new TextEncoder().encode(text),
        mimeType: "application/json",
      })
      .catch(() => false);
  return text;
}

/** A new style with the looks of `styles` over each other, the first the
 *  lowest; answers its id. */
export async function mergeGraphicStyles(
  host: BundleHost,
  styles: readonly string[],
  name?: string,
): Promise<string | null> {
  host = hostHere(host);
  const merge = {
    op: "mergeGraphicStyles",
    args: { styles: [...styles], name },
  };
  const ids = await added(host, () =>
    run(host, MERGE_GRAPHIC_STYLES_COMMAND_ID, M.merging, merge as Mutation),
  );
  return ids[0] ?? null;
}

/** The styles the selected objects follow, each once. */
async function followedBySelection(host: BundleHost): Promise<string[]> {
  const items = host.selection.get();
  if (items.length === 0) return [];
  const rows = await appearancesOf(host, items);
  return [...new Set(rows.flatMap((r) => r.style ?? []))];
}

const payloadOf = (payload: unknown): Record<string, unknown> =>
  payload && typeof payload === "object"
    ? (payload as Record<string, unknown>)
    : {};
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const word = (v: unknown): string => (typeof v === "string" ? v : "");

/** Payloads: save `{ name?, link? }`, apply, redefine and delete
 *  `{ styleId }`, rename `{ styleId, name }`, import `{ json? }`, export
 *  `{ styles?, save? }`, merge `{ styles?, name? }`. */
export function contributeGraphicStyleCommands(host: BundleHost): Disposable {
  const command = (
    id: string,
    title: string,
    handler: (p: Record<string, unknown>) => Promise<unknown>,
  ) =>
    registerCommand(host, {
      id,
      title,
      category: GRAPHIC_STYLES_COMMAND_CATEGORY,
      handler: (_paged, payload) => handler(payloadOf(payload)),
    });
  /** The command of one style, which the payload names. */
  const ofStyle = (
    id: string,
    title: string,
    work: (style: string, p: Record<string, unknown>) => Promise<unknown>,
  ) =>
    command(id, title, async (p) => {
      const style = word(p.styleId);
      if (style !== "") await work(style, p);
      else refused(host, id, "invalidValue: style: name one");
    });
  const subs = [
    command(SAVE_GRAPHIC_STYLE_COMMAND_ID, M.save, async (p) => {
      await applySaveGraphicStyle(host, p);
    }),
    ofStyle(APPLY_GRAPHIC_STYLE_COMMAND_ID, M.apply, (style) =>
      applyGraphicStyleToSelection(host, style),
    ),
    ofStyle(REDEFINE_GRAPHIC_STYLE_COMMAND_ID, M.redefine, (style) =>
      applyRedefineGraphicStyle(host, style),
    ),
    command(BREAK_GRAPHIC_STYLE_LINK_COMMAND_ID, M.breakLink, async () => {
      await applyBreakGraphicStyleLink(host);
    }),
    ofStyle(RENAME_GRAPHIC_STYLE_COMMAND_ID, M.rename, (style, p) =>
      applyRenameGraphicStyle(host, style, word(p.name)),
    ),
    ofStyle(DELETE_GRAPHIC_STYLE_COMMAND_ID, M.delete, (style) =>
      applyDeleteGraphicStyle(host, style),
    ),
    command(IMPORT_GRAPHIC_STYLES_COMMAND_ID, M.import, (p) =>
      importGraphicStyles(host, word(p.json) || undefined),
    ),
    command(EXPORT_GRAPHIC_STYLES_COMMAND_ID, M.export, (p) =>
      exportGraphicStyles(host, strings(p.styles), p.save !== false),
    ),
    command(MERGE_GRAPHIC_STYLES_COMMAND_ID, M.merge, async (p) => {
      const named = strings(p.styles);
      const styles = named.length > 0 ? named : await followedBySelection(host);
      return mergeGraphicStyles(host, styles, word(p.name) || undefined);
    }),
  ];
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
