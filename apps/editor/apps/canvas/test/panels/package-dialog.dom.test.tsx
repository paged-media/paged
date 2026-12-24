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

// File ▸ Package for handoff… over the real engine (Direct Layout 13.22): the
// dialog reads the package before writing it; a missing link holds the
// package back until it is relinked, here from a folder the user picks;
// Create package… writes the document, its links and the report into a new
// folder. Then the package is opened elsewhere: the packaged IDML loads in
// the engine and each collected link resolves from the package's own Links/
// folder, the source folder never consulted.

import { afterEach, describe, expect, test } from "bun:test";
import type { LinkSummary } from "@paged-media/client";
import type { FolderHandle } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  buildPackageCommands,
  PACKAGE_COMMAND,
  PackageDialog,
} from "../../src/app/package/package-command";
import { linkFilesIn } from "../../src/app/package/package-files";
import { relinkToFile } from "../../src/document/relink";
import { mountPanel, unmountAll } from "./harness";

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

/** A folder in memory, shaped as the File System Access API's handle. */
interface MemoryFolder extends FolderHandle {
  readonly files: Map<string, Uint8Array>;
  readonly folders: Map<string, MemoryFolder>;
}

function memoryFolder(name: string): MemoryFolder {
  const files = new Map<string, Uint8Array>();
  const folders = new Map<string, MemoryFolder>();
  const fileHandle = (file: string) => ({
    kind: "file" as const,
    name: file,
    getFile: async () => ({
      arrayBuffer: async () => files.get(file)!.slice().buffer,
    }),
    createWritable: async () => {
      const parts: Uint8Array[] = [];
      return {
        write: async (data: BufferSource | Blob) => {
          parts.push(
            new Uint8Array(
              data instanceof Blob
                ? await data.arrayBuffer()
                : ArrayBuffer.isView(data)
                  ? data.buffer.slice(
                      data.byteOffset,
                      data.byteOffset + data.byteLength,
                    )
                  : data,
            ),
          );
        },
        close: async () => {
          const whole = new Uint8Array(
            parts.reduce((n, p) => n + p.byteLength, 0),
          );
          let at = 0;
          for (const p of parts) {
            whole.set(p, at);
            at += p.byteLength;
          }
          files.set(file, whole);
        },
      };
    },
  });
  const folder: MemoryFolder = {
    kind: "directory",
    name,
    files,
    folders,
    async getDirectoryHandle(sub, options) {
      let f = folders.get(sub);
      if (!f) {
        if (!options?.create)
          throw new DOMException(`${sub} not found`, "NotFoundError");
        f = memoryFolder(sub);
        folders.set(sub, f);
      }
      return f;
    },
    async getFileHandle(file, options) {
      if (!files.has(file)) {
        if (!options?.create)
          throw new DOMException(`${file} not found`, "NotFoundError");
        files.set(file, new Uint8Array());
      }
      return fileHandle(file);
    },
    async *values() {
      for (const f of folders.values()) yield f;
      for (const file of files.keys()) yield fileHandle(file);
    },
  };
  return folder;
}

/** Every file of a folder, by its path. */
function listing(folder: MemoryFolder, prefix = ""): string[] {
  return [
    ...[...folder.files.keys()].map((f) => prefix + f),
    ...[...folder.folders].flatMap(([n, f]) => listing(f, `${prefix}${n}/`)),
  ].sort();
}

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const picker = globalThis as { showDirectoryPicker?: unknown };
const before = picker.showDirectoryPicker;
afterEach(() => {
  picker.showDirectoryPicker = before;
  delete (navigator as unknown as { webdriver?: boolean }).webdriver;
  unmountAll();
});

describe("Package for handoff", () => {
  test("DL-13.22 — a package collects each link; unpacked elsewhere, the document resolves every collected link without the source folder", async () => {
    covers("command:paged.file.package");
    expect(PACKAGE_COMMAND).toBe("paged.file.package");
    // The source folder holds the logo the document links to; the
    // package goes into a new, empty folder.
    const source = memoryFolder("Art");
    source.files.set("logo.png", PNG);
    const target = memoryFolder("Issue 04 package");
    const asked: string[] = [];
    picker.showDirectoryPicker = async (o: { id?: string }) => {
      asked.push(o.id ?? "");
      return o.id === "paged-links" ? source : target;
    };
    // happy-dom reports a driven browser, where no picker is offered.
    Object.defineProperty(navigator, "webdriver", {
      configurable: true,
      value: false,
    });

    const h = await mountPanel(PackageDialog, {
      id: "paged.file.packageDialog",
      document: "blank",
    });
    for (const c of buildPackageCommands())
      if (!h.registries.commands.get(c.id)) h.registries.commands.register(c);
    const page = h.handle!.pageIds[0];
    const frame = async () =>
      (
        (await h.mutate({
          op: "insertFrame",
          args: { pageId: page, bounds: [72, 72, 200, 200] },
        } as never)) as unknown as { payload: { createdId: { id: string } } }
      ).payload.createdId.id;
    // A picture linked to a file the editor cannot read, and one placed
    // from its bytes.
    const linked = await frame();
    await h.mutate({
      op: "placeImage",
      args: { elementId: linked, uri: "file:///art/studio/logo.png" },
    } as never);
    const embedded = await frame();
    await h.mutate({
      op: "replaceImageBytes",
      args: { elementId: embedded, bytes: Array.from(PNG) },
    } as never);

    await h.act(() => h.registries.commands.invoke(PACKAGE_COMMAND));
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 100 && !ok(); i++) {
        await new Promise((r) => setTimeout(r, 20));
        await h.settle();
      }
    };
    await until(() => q("[data-package-row=links]") !== null);
    expect(q("[data-package-row=links]")!.textContent).toBe(
      "Linked artwork · 1 of 2",
    );
    expect(q("[data-package-missing]")!.textContent).toContain(
      "logo.png is missing. Relink it before collecting files.",
    );
    expect(q<HTMLButtonElement>("[data-package-create]")!.disabled).toBe(true);

    // Relinked from the folder that holds it.
    await h.click(q("[data-package-find]")!);
    await until(
      () =>
        q("[data-package-row=links]")?.textContent ===
        "Linked artwork · 2 of 2",
    );
    expect(q("[data-package-missing]")).toBeNull();
    expect(
      [...document.querySelectorAll("[data-package-file]")].map((e) =>
        e.getAttribute("data-package-file"),
      ),
    ).toContain("Links/logo.png");
    const create = q<HTMLButtonElement>("[data-package-create]")!;
    expect(create.disabled).toBe(false);
    await h.click(create);
    await until(() => q("[data-package-dialog]") === null);
    expect(asked).toEqual(["paged-links", "paged-package"]);

    const files = listing(target);
    expect(files).toContain("Untitled document.idml");
    expect(files).toContain("Untitled document.paged");
    expect(files).toContain("Links/logo.png");
    expect(files).toContain("Instructions.txt");
    expect(files).toContain("Untitled document Report.txt");
    const collected = files.filter((f) => f.startsWith("Links/"));
    expect(collected).toHaveLength(2);
    const report = new TextDecoder().decode(
      target.files.get("Untitled document Report.txt"),
    );
    expect(report).toContain("Links: 2");
    expect(report).toMatch(/logo\.png\s+written/);

    // Elsewhere: the packaged IDML opens, and every link it names is found
    // in the package's Links/ folder, the source folder out of reach.
    source.files.clear();
    await h.client.loadDocument(target.files.get("Untitled document.idml")!);
    const rows = await h.client.collection<LinkSummary>("links");
    expect(rows).toHaveLength(2);
    const find = await linkFilesIn(target);
    for (const row of rows) {
      const file = find(row.uri);
      expect(file?.name).toBeDefined();
      const bytes = new Uint8Array(await (await file!.getFile()).arrayBuffer());
      expect(
        await relinkToFile(h.paged, row.hostSelfId, {
          name: file!.name,
          bytes,
          mimeType: "image/png",
        }),
      ).toBe(true);
    }
    const resolved = await h.client.collection<LinkSummary>("links");
    expect(resolved.map((r) => r.status)).toEqual(["ok", "ok"]);
  });
});
