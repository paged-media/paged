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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Workbook files for the tests, made from one the worksheet wrote: its parts
// changed and packed again, and the ones no one should have to open.

import { crc32 } from "node:zlib";

/** A zip of `files`, nothing packed smaller. */
export function zip(files: Iterable<[string, string | Uint8Array]>): Buffer {
  const bodies: Buffer[] = [];
  const entries: Buffer[] = [];
  let at = 0;
  for (const [path, content] of files) {
    const name = Buffer.from(path);
    const data = Buffer.from(content);
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0);
    facts.writeUInt32LE(crc32(data), 10);
    facts.writeUInt32LE(data.length, 14);
    facts.writeUInt32LE(data.length, 18);
    facts.writeUInt16LE(name.length, 22);
    const body = Buffer.concat([Buffer.from("PK\x03\x04"), facts, name, data]);
    const end = Buffer.alloc(14);
    end.writeUInt32LE(at, 10);
    entries.push(
      Buffer.concat([
        Buffer.from("PK\x01\x02\x14\x00", "latin1"),
        facts,
        end,
        name,
      ]),
    );
    bodies.push(body);
    at += body.length;
  }
  const index = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...bodies, index, end]);
}

const MAIN = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** `workbook`'s parts with its first sheet hidden. */
export function firstHidden(parts: Map<string, Buffer>): Buffer {
  return changed(parts, "xl/workbook.xml", (xml) =>
    xml.replace(/<sheet /, '<sheet state="hidden" '),
  );
}

/** As a workbook with macros: its type, and a project no one runs. */
export function withMacros(parts: Map<string, Buffer>): Buffer {
  const files = new Map(parts);
  files.set("xl/vbaProject.bin", Buffer.from("not a project that runs"));
  const types = files
    .get("[Content_Types].xml")!
    .toString()
    .replace(
      `${MAIN}.sheet.main+xml`,
      "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
    )
    .replace(
      "</Types>",
      '<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
    );
  files.set("[Content_Types].xml", Buffer.from(types));
  return changed(files, "xl/_rels/workbook.xml.rels", (xml) =>
    xml.replace(
      "</Relationships>",
      '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>',
    ),
  );
}

/** As a template. */
export function asTemplate(parts: Map<string, Buffer>): Buffer {
  return changed(parts, "[Content_Types].xml", (xml) =>
    xml.replace(`${MAIN}.sheet.main+xml`, `${MAIN}.template.main+xml`),
  );
}

function changed(
  parts: Map<string, Buffer>,
  name: string,
  to: (xml: string) => string,
): Buffer {
  const was = parts.get(name)!.toString();
  const now = to(was);
  if (now === was) throw new Error(`${name} did not change`);
  return zip(new Map([...parts, [name, Buffer.from(now)]]));
}
