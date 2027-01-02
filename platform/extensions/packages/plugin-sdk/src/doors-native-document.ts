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

// The NATIVE-DOCUMENT door (`host.nativeDocument`; ADR-021): the
// isolate-safe replacement for an importer or exporter reaching through
// `host.editor.client`. It reads the document's core-owned parts, puts a
// package a plugin made in the active document's place, and makes a new one
// of blank pages there. The gates are `capabilities.document.readNative` and
// `.openNative`; the IO, and the question about unsaved work, are the
// editor's backend's.

import type {
  NativeDocumentSurface,
  NewDocumentPages,
} from "@paged-media/plugin-api";

/**
 * What the editor injects to back `host.nativeDocument`. A headless host
 * injects none: the reads answer `null` and `[]`, `open` and `create` reject,
 * and `supports("document.readNative@1")` / `("document.openNative@1")` are
 * false. One without `create` answers `supports("document.createNative@1")`
 * with false.
 */
export interface NativeDocumentBackend {
  readModel(): Promise<Uint8Array | null>;
  readComposition(): Promise<Uint8Array | null>;
  listParts(prefix?: string): Promise<string[]>;
  open(bytes: Uint8Array): Promise<void>;
  create?(pages: NewDocumentPages, fill?: () => Promise<void>): Promise<void>;
}

const noBackend = (door: string, feature: string): Error =>
  new Error(
    `host.nativeDocument.${door}: the host wired no nativeDocument backend ` +
      `(supports("${feature}") is false; the editor injects one)`,
  );

/** The door for one bundle; `mayRead` and `mayOpen` are its gates. */
export function createNativeDocumentSurface(
  backend: NativeDocumentBackend | undefined,
  mayRead: (door: string) => void,
  mayOpen: (door: string) => void,
): NativeDocumentSurface {
  return {
    async readModel() {
      mayRead("nativeDocument.readModel");
      return backend ? backend.readModel() : null;
    },
    async readComposition() {
      mayRead("nativeDocument.readComposition");
      return backend ? backend.readComposition() : null;
    },
    async listParts(prefix) {
      mayRead("nativeDocument.listParts");
      return backend ? backend.listParts(prefix) : [];
    },
    async open(bytes) {
      mayOpen("nativeDocument.open");
      if (!backend) throw noBackend("open", "document.openNative@1");
      return backend.open(bytes);
    },
    async create(pages, fill) {
      mayOpen("nativeDocument.create");
      if (!backend?.create)
        throw noBackend("create", "document.createNative@1");
      const { size, count = 1, margin = 0 } = pages;
      const sides = size.every((side) => Number.isFinite(side) && side > 0);
      if (!sides || !Number.isInteger(count) || count < 1 || !(margin >= 0))
        throw new Error("host.nativeDocument.create: no such pages");
      return backend.create({ size, count, margin }, fill);
    },
  };
}
