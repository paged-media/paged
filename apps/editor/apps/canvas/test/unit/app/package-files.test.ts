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

// Package for handoff's folder side (app/package/package-files.ts; Direct
// Layout 13.22): the engine's plan written file by file into a folder the
// user picked, its folders made on the way, and a missing link's file found
// in a folder by its name. What the package holds is the engine's (engine
// ADR 1392, its tests).

import { describe, expect, test } from "bun:test";
import type { PackageContents } from "@paged-media/client";

import {
  collectPackage,
  linkFilesIn,
  writePackage,
} from "../../../src/app/package/package-files";

/** A folder in memory: its files by path. */
function folder(name: string, files = new Map<string, Uint8Array>(), at = "") {
  const file = (n: string) => ({
    kind: "file" as const,
    name: n,
    getFile: async () => ({
      arrayBuffer: async () => files.get(at + n)!.slice().buffer,
    }),
    createWritable: async () => ({
      write: async (data: BufferSource | Blob) => {
        files.set(at + n, new Uint8Array(data as ArrayBuffer));
      },
      close: async () => {},
    }),
  });
  const handle = {
    kind: "directory" as const,
    name,
    files,
    getDirectoryHandle: async (sub: string, o?: { create?: boolean }) => {
      const prefix = `${at}${sub}/`;
      if (!o?.create && ![...files.keys()].some((k) => k.startsWith(prefix)))
        throw new DOMException(`${sub} not found`, "NotFoundError");
      return folder(sub, files, prefix);
    },
    getFileHandle: async (n: string) => file(n),
    async *values() {
      const seen = new Set<string>();
      for (const key of files.keys()) {
        if (!key.startsWith(at)) continue;
        const rest = key.slice(at.length);
        const [head, ...tail] = rest.split("/");
        if (seen.has(head!)) continue;
        seen.add(head!);
        if (tail.length) yield folder(head!, files, `${at}${head}/`);
        else yield file(head!);
      }
    },
  };
  return handle;
}

const text = (s: string) => new TextEncoder().encode(s);

describe("the package's folder", () => {
  test("the plan's files are written by their paths, folders made on the way", async () => {
    const contents = {
      name: "Issue 04",
      files: [
        { path: "Issue 04.idml", bytes: text("idml"), copyFrom: null },
        { path: "Links/logo.png", bytes: text("png"), copyFrom: null },
        {
          path: "Document fonts/Fraunces.ttf",
          bytes: text("ttf"),
          copyFrom: null,
        },
        { path: "Instructions.txt", bytes: text("read me"), copyFrom: null },
      ],
      report: {} as PackageContents["report"],
      reportText: "",
    } satisfies PackageContents;
    const target = folder("Package");
    expect(await writePackage(target, contents)).toBe(4);
    expect([...target.files.keys()].sort()).toEqual([
      "Document fonts/Fraunces.ttf",
      "Instructions.txt",
      "Issue 04.idml",
      "Links/logo.png",
    ]);
    expect(new TextDecoder().decode(target.files.get("Links/logo.png"))).toBe(
      "png",
    );
  });

  test("the plan is the engine's, asked for by the document's name", async () => {
    const asked: unknown[] = [];
    await collectPackage(
      {
        packagePlan: async (q) => {
          asked.push(q);
          return {} as PackageContents;
        },
      },
      "",
    );
    expect(asked).toEqual([{ name: "document" }]);
  });

  test("a link's file is found in the folder's Links/, then in the folder", async () => {
    const files = new Map<string, Uint8Array>([
      ["Links/photo 1.jpg", text("a")],
      ["logo.png", text("b")],
    ]);
    const find = await linkFilesIn(folder("pkg", files));
    expect(find("file:Links/photo%201.jpg")?.name).toBe("photo 1.jpg");
    expect(find("file:///art/studio/logo.png")?.name).toBe("logo.png");
    expect(find("file:///elsewhere/none.png")).toBeNull();
    expect(find("")).toBeNull();
    const empty = await linkFilesIn(folder("none"));
    expect(empty("file:///x/logo.png")).toBeNull();
  });
});
