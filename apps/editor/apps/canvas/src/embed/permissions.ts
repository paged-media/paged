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

// The host's permissions (editor ADR 1253; the brief's 14.10 and embed
// rule 1). A permission names what a customer may do beyond filling the
// document: export it, open another file, place one. The host can only
// take away: a permission set to false becomes a feature denial, a ceiling
// no feature rule lifts, so every door that asks the feature store — the
// menus, the context menu, shortcuts, command search, pinned items, a
// script's or a plugin's `invoke`, drops and the embedding API — refuses
// alike. `true` adds nothing, and a name the editor does not know is
// ignored with a diagnostic: an unrecognized permission cannot enlarge the
// editor.
//
// What the editor does not enforce: the engine has no export permission
// yet (paged-template's `Permission` names edits, not outputs), so a
// script that calls the engine's export directly is not refused there.
// That is engine work (Direct Layout EN-3); until then the denial is the
// editor's, and says so.

import type { FeatureId } from "@paged-media/shell";

import { diagnostic, type Diagnostic } from "./diagnostics";
import { notPermitted } from "./errors";

/** What each permission withholds, as feature ids and globs. */
export const PERMISSIONS = {
  /** Export or download the document: PDF, IDML, SVG, the asset exports
   *  and every module's export. */
  export: [
    "command:paged.file.export*",
    "command:paged.file.saveAsIdml",
    "command:paged.file.assetExport",
    "command:paged.assetExport.*",
    "command:paged.verb.export",
    "command:paged.library.exportAse",
    "command:media.paged.*.export*",
    "command:media.paged.*.command.export*",
    "command:media.paged.image.command.smartExportContents",
  ],
  /** Open or import another file: File ▸ Open, New, a recent file, a
   *  dropped document. */
  open: [
    "command:paged.file.open*",
    "command:paged.file.new*",
    "command:paged.file.importSvg",
    "command:paged.template.openAsTemplate",
    "command:media.paged.data.command.openDataset",
    "command:media.paged.image.command.openImage",
  ],
  /** Place a file into the document: Place, a dropped picture, a module's
   *  place. */
  place: [
    "command:paged.insert.placeImage",
    "command:media.paged.doc.command.placeDoc",
    "command:media.paged.sheet.command.place",
    "command:media.paged.pdf.placeVectors",
  ],
} as const satisfies Record<string, readonly FeatureId[]>;

export type PermissionName = keyof typeof PERMISSIONS;

/** The host's permissions: each true unless set to false. */
export type EditorPermissions = {
  readonly [K in PermissionName]?: boolean;
};

/** The command the embedding API's `exportPdf` asks about. */
export const EXPORT_PDF_COMMAND = "paged.file.exportPdf";

/**
 * The embedding API's door: it asks what every other door asks — whether
 * the editor offers the command — and refuses with `notPermitted` when it
 * does not.
 */
export function assertPermitted(
  commands: { offered?(id: string): boolean },
  commandId: string,
  what: string,
): void {
  if (commands.offered?.(commandId) === false)
    throw notPermitted(what, "the host's permissions withhold it");
}

/** The denials a host's permissions make, and what was ignored. */
export function permissionDenials(permissions: unknown): {
  readonly denials: readonly FeatureId[];
  readonly diagnostics: readonly Diagnostic[];
} {
  const denials: FeatureId[] = [];
  const diagnostics: Diagnostic[] = [];
  if (permissions === undefined) return { denials, diagnostics };
  if (
    typeof permissions !== "object" ||
    permissions === null ||
    Array.isArray(permissions)
  )
    return {
      denials,
      diagnostics: [
        diagnostic(
          "unknownPermission",
          "The permissions are not an object of names and booleans: ignored.",
        ),
      ],
    };
  for (const [name, value] of Object.entries(permissions)) {
    if (!Object.hasOwn(PERMISSIONS, name)) {
      diagnostics.push(
        diagnostic(
          "unknownPermission",
          `The permission "${name}" is not one the editor knows (${Object.keys(PERMISSIONS).join(", ")}): ignored. It does not enlarge what the editor offers.`,
          { permission: name },
        ),
      );
      continue;
    }
    if (typeof value !== "boolean") {
      diagnostics.push(
        diagnostic(
          "unknownPermission",
          `The permission "${name}" is not true or false: ignored.`,
          { permission: name },
        ),
      );
      continue;
    }
    if (value === false) denials.push(...PERMISSIONS[name as PermissionName]);
  }
  return { denials, diagnostics };
}
