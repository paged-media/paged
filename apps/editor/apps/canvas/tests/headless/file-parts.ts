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

import { createHash } from "node:crypto";
import { basename } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";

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

/** A PNG without its packing: the browser's build has another deflate. */
function unpacked(png: Buffer): Buffer {
  const out: Buffer[] = [];
  const packed: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    const end = at + 12 + png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      packed.push(png.subarray(at + 8, end - 4));
    else out.push(png.subarray(at, end));
  }
  return Buffer.concat([...out, inflateSync(Buffer.concat(packed))]);
}

/** How many changes a session had made to a workbook when it placed a table:
 *  it tells two states of one session apart and says nothing else. */
const COUNTED = /(contentVersion(?:\\?"|&quot;):)\d+/g;

/** The parts of a `.paged` file, a picture under the hash of what it shows
 *  wherever it is named by the hash of its bytes. The manifest holds the
 *  hashes of the packed parts. */
export function contents(paged: Uint8Array): Map<string, Buffer> {
  const all = parts(paged);
  all.delete("manifest.json");
  const names: [string, string][] = [];
  for (const [path, bytes] of all) {
    const name = basename(path);
    if (
      bytes.toString("latin1", 1, 4) !== "PNG" ||
      !/^[0-9a-f]{32}$/.test(name)
    )
      continue;
    const shown = unpacked(bytes);
    const hash = createHash("md5").update(shown).digest("hex");
    names.push([name, hash]);
    all.delete(path);
    all.set(path.replace(name, hash), shown);
  }
  for (const [path, bytes] of all) {
    let text = bytes.toString("latin1").replace(COUNTED, (_, key) => `${key}0`);
    for (const [name, hash] of names) text = text.replaceAll(name, hash);
    all.set(path, Buffer.from(text, "latin1"));
  }
  return all;
}

/** A PDF's objects, each stream unpacked. */
export function pdfObjects(pdf: Uint8Array): Map<string, Buffer> {
  const text = Buffer.from(pdf).toString("latin1");
  const out = new Map<string, Buffer>();
  for (const [, id, body] of text.matchAll(/(\d+) 0 obj\s([^]*?)endobj/g)) {
    const stream = /stream\r?\n([^]*)\r?\nendstream/.exec(body!);
    let bytes = Buffer.from(body!, "latin1");
    if (stream) {
      const head = body!.slice(0, stream.index).replace(/\/Length \d+/, "");
      const data = Buffer.from(stream[1]!, "latin1");
      const packed = head.includes("/FlateDecode");
      bytes = Buffer.concat([
        Buffer.from(head, "latin1"),
        packed ? inflateSync(data) : data,
      ]);
    }
    out.set(id!, bytes);
  }
  return out;
}
