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

// The faces a document is set in (extensions ADR 1119). The native `paged`
// finds them (the document's `Document fonts/`, the font folders and files
// its options name, the system's folders) and `paged fonts` names each
// face's file. The JavaScript host lays text out in the same files, so a
// plug-in that measures text sees the line breaks the native program writes.

import { readFileSync } from "node:fs";

import type { HostFace } from "@paged-media/plugin-sdk";

import { must, NATIVE_OPTIONS, type Captured } from "./native";

/** A row of `paged fonts --json`: a family and a style the text asks for,
 *  and the file that serves it (null: the fallback face, or nothing). */
interface FontRow {
  family: string;
  style: string;
  path: string | null;
}

const NAMES = new Set(NATIVE_OPTIONS.fonts.map((o) => o.name));

/** The options among `native` that `paged fonts` takes: where faces and
 *  links are looked for. */
export const fontOptions = (native: readonly string[]): string[] =>
  native.filter((a) => NAMES.has(a.replace(/^--|=.*$/gs, "")));

/** The faces `paged fonts` answered with, read from their files. A family
 *  one file serves is given it for every style, one set later included.
 *
 *  What an answer says on stderr is dropped: remarks on how the native
 *  program would convert the document's colours and draw it, which it does
 *  not do here, and makes again where it does. */
export function facesOf(answer: Captured): HostFace[] {
  const rows = JSON.parse(must(answer, "fonts", () => {})) as FontRow[];
  const families = new Map<string, FontRow[]>();
  for (const row of rows)
    families.set(row.family, [...(families.get(row.family) ?? []), row]);
  const files = new Map<string, Uint8Array>();
  const read = (path: string): Uint8Array => {
    const bytes = files.get(path) ?? new Uint8Array(readFileSync(path));
    files.set(path, bytes);
    return bytes;
  };
  return [...families].flatMap(([family, styles]): HostFace[] => {
    const [one, ...others] = new Set(styles.map((r) => r.path));
    if (one && others.length === 0)
      return [{ family, style: null, bytes: read(one) }];
    return styles.flatMap(({ style, path }) =>
      path === null ? [] : [{ family, style, bytes: read(path) }],
    );
  });
}
