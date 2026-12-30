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

// Two files compared by what they hold: the parts of a zip, unpacked.

import { inflateRawSync } from "node:zlib";

/** The files of a zip, a zip inside one by its own. */
export function parts(zip: Uint8Array): Map<string, Buffer> {
  const b = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const out = new Map<string, Buffer>();
  const end = b.lastIndexOf("PK\x05\x06", undefined, "latin1");
  let at = b.readUInt32LE(end + 16);
  for (let left = b.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [name, extra, note] = [28, 30, 32].map((o) => b.readUInt16LE(at + o));
    const local = b.readUInt32LE(at + 42);
    const data =
      local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(data, data + b.readUInt32LE(at + 20));
    const bytes = b.readUInt16LE(at + 10) === 0 ? raw : inflateRawSync(raw);
    const path = b.toString("utf8", at + 46, at + 46 + name!);
    if (bytes.subarray(0, 4).equals(Buffer.from("PK\x03\x04", "latin1")))
      for (const [inner, content] of parts(bytes))
        out.set(`${path}/${inner}`, content);
    else out.set(path, bytes);
    at += 46 + name! + extra! + note!;
  }
  return out;
}

/** The names under which `a` and `b` differ. */
export function differing(
  a: Map<string, Buffer>,
  b: Map<string, Buffer>,
): string[] {
  const names = new Set([...a.keys(), ...b.keys()]);
  return [...names].filter((n) => !a.get(n) || !b.get(n)?.equals(a.get(n)!));
}
