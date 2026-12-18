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

// Package for handoff (Direct Layout 13.22): the engine decides the package
// (`packagePlan`, engine ADR 1392) — the document as `.idml` with its links
// pointed into `Links/` and as `.paged`, the linked files the document
// holds, the faces registered with it that their licence lets a copy take,
// `Instructions.txt` and the report — as it does for `paged package`. The
// browser gives the editor a folder handle, not a path, so the IDML's links
// are spelled relative to the package (`Links/<name>`), and this writes the
// plan's files into the folder the user picked.

import type { PackageContents } from "@paged-media/client";
import {
  filesInFolder,
  writeInFolder,
  type FolderFileHandle,
  type FolderHandle,
} from "@paged-media/shell";

/** What the package reads of the engine. */
export interface PackageSource {
  packagePlan(query: { name: string }): Promise<PackageContents>;
}

/** The package of the open document, named `name`. */
export function collectPackage(
  source: PackageSource,
  name: string,
): Promise<PackageContents> {
  return source.packagePlan({ name: name || "document" });
}

/** Write the package's files into `folder` (new, or empty); how many. */
export async function writePackage(
  folder: FolderHandle,
  contents: PackageContents,
): Promise<number> {
  for (const file of contents.files)
    await writeInFolder(folder, file.path.split("/"), file.bytes);
  return contents.files.length;
}

/** The file in `folder` a link's URI names, by its file name: in the
 *  folder's `Links/` first, then in the folder itself. What Find missing
 *  files in a folder… relinks to. */
export async function linkFilesIn(
  folder: FolderHandle,
): Promise<(uri: string) => FolderFileHandle | null> {
  const here = await filesInFolder(folder);
  const links = await folder
    .getDirectoryHandle("Links")
    .then(filesInFolder, () => new Map<string, FolderFileHandle>());
  return (uri) => {
    let name =
      uri
        .replace(/^file:(\/\/)?/, "")
        .split(/[/\\]/)
        .pop() ?? "";
    try {
      name = decodeURIComponent(name);
    } catch {
      // A stray `%` is part of the name.
    }
    if (!name) return null;
    return links.get(name) ?? here.get(name) ?? null;
  };
}
