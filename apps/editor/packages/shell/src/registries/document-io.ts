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

// K-2 / S-06 — the document importer + exporter registries (closes
// plugin-sheets S-06 ↔ plugin-image I-05; the platform RFI Wave 3 IO).
//
// An IMPORTER claims file extensions / MIME types; the open + drag-drop
// flow consults this registry by extension and routes a matching file's
// bytes to the importer's `import()` INSTEAD of the default IDML loader —
// the plugin owns what the file becomes (load into its own engine, lower
// a range, …; it does not replace the document unless it chooses to). An
// EXPORTER produces bytes on demand; the export panel lists the
// registered exporters and pulls on save.
//
// The contribution shapes are @paged-media/plugin-api's, used as is (one
// definition, ADR 226): a bundle's contract-typed registration IS the
// shell's type.

import type * as Api from "@paged-media/plugin-api";

import type { Disposable } from "./types";

/** A file handed to an importer — bytes already read at the host
 *  boundary (the contract never leaks a DOM `File`). The contract's
 *  `ImportRequest`. */
export type ImportRequest = Api.ImportRequest;

/** An importer: its extensions (leading dot, lowercased — `[".xlsx"]`),
 *  optional MIME types, and `import()`. The contract's
 *  `ImporterContribution`. */
export type ImporterContribution = Api.ImporterContribution;

/** What an exporter yields. The contract's `ExportResult`. */
export type ExportResult = Api.ExportResult;

/** An exporter: the extension the produced file carries (leading dot,
 *  `".xlsx"`), an optional MIME type, and `export()`. The contract's
 *  `ExporterContribution`. */
export type ExporterContribution = Api.ExporterContribution;

export type ImporterRegistryEvent =
  | { kind: "registered"; contribution: ImporterContribution }
  | { kind: "unregistered"; id: string };
export type ExporterRegistryEvent =
  | { kind: "registered"; contribution: ExporterContribution }
  | { kind: "unregistered"; id: string };

export interface ImporterRegistry extends Api.ImporterRegistry {
  register(contribution: ImporterContribution): Disposable;
  unregister(id: string): void;
  list(): ImporterContribution[];
  /** First importer whose extensions (then MIME types) match the given
   *  file. null = none → the caller falls back to the default IDML load. */
  resolve(fileName: string, mimeType?: string): ImporterContribution | null;
  /** The union of all registered extensions, for a file-picker `accept`. */
  acceptExtensions(): string[];
  onChange(handler: (event: ImporterRegistryEvent) => void): Disposable;
  /** Hear every import that finished, whoever ran it: File ▸ Open, a drop,
   *  a placed picture, a script. `id` is the importer's. */
  onImported(handler: (id: string) => void): Disposable;
}

export interface ExporterRegistry extends Api.ExporterRegistry {
  register(contribution: ExporterContribution): Disposable;
  unregister(id: string): void;
  list(): ExporterContribution[];
  onChange(handler: (event: ExporterRegistryEvent) => void): Disposable;
}

/** Lowercased extension incl. the leading dot (`"BUDGET.XLSX"` → `".xlsx"`),
 *  or `""` when the name has none. */
export function fileExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  const base = slash >= 0 ? name.slice(slash + 1) : name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

/** Default in-memory `ImporterRegistry` — keyed by `id`. A duplicate id is
 *  rejected loudly (a bug). Two importers may claim the SAME extension;
 *  `resolve` returns the first registered (multi-plugin contention policy
 *  ships at P7, like edit contexts). */
export function createImporterRegistry(): ImporterRegistry {
  const byId = new Map<string, ImporterContribution>();
  const listeners = new Set<(e: ImporterRegistryEvent) => void>();
  const finished = new Set<(id: string) => void>();
  const emit = (e: ImporterRegistryEvent) => {
    for (const fn of listeners) fn(e);
  };
  return {
    register(contribution) {
      if (byId.has(contribution.id)) {
        throw new Error(
          `ImporterRegistry: id "${contribution.id}" already registered`,
        );
      }
      const served: ImporterContribution = {
        ...contribution,
        async import(request) {
          await contribution.import(request);
          for (const fn of [...finished]) fn(contribution.id);
        },
      };
      byId.set(contribution.id, served);
      emit({ kind: "registered", contribution: served });
      return {
        dispose() {
          if (byId.delete(contribution.id)) {
            emit({ kind: "unregistered", id: contribution.id });
          }
        },
      };
    },
    unregister(id) {
      if (byId.delete(id)) emit({ kind: "unregistered", id });
    },
    list: () => Array.from(byId.values()),
    resolve(fileName, mimeType) {
      const ext = fileExtension(fileName);
      if (ext) {
        for (const imp of byId.values()) {
          if (imp.extensions.some((e) => e.toLowerCase() === ext)) return imp;
        }
      }
      if (mimeType) {
        for (const imp of byId.values()) {
          if (imp.mimeTypes?.includes(mimeType)) return imp;
        }
      }
      return null;
    },
    acceptExtensions() {
      const set = new Set<string>();
      for (const imp of byId.values()) {
        for (const e of imp.extensions) set.add(e.toLowerCase());
      }
      return Array.from(set);
    },
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
    onImported(handler) {
      finished.add(handler);
      return { dispose: () => void finished.delete(handler) };
    },
  };
}

/** Default in-memory `ExporterRegistry` — keyed by `id`. */
export function createExporterRegistry(): ExporterRegistry {
  const byId = new Map<string, ExporterContribution>();
  const listeners = new Set<(e: ExporterRegistryEvent) => void>();
  const emit = (e: ExporterRegistryEvent) => {
    for (const fn of listeners) fn(e);
  };
  return {
    register(contribution) {
      if (byId.has(contribution.id)) {
        throw new Error(
          `ExporterRegistry: id "${contribution.id}" already registered`,
        );
      }
      byId.set(contribution.id, contribution);
      emit({ kind: "registered", contribution });
      return {
        dispose() {
          if (byId.delete(contribution.id)) {
            emit({ kind: "unregistered", id: contribution.id });
          }
        },
      };
    },
    unregister(id) {
      if (byId.delete(id)) emit({ kind: "unregistered", id });
    },
    list: () => Array.from(byId.values()),
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
  };
}

/** The document kinds the modules bring (editor ADR 1266), by id. */
export interface DocumentKindRegistry extends Api.DocumentKindRegistry {
  register(contribution: Api.DocumentKindContribution): Disposable;
  active(id: string): boolean;
  get(id: string): Api.DocumentKindContribution | undefined;
  list(): Api.DocumentKindContribution[];
  onChange(handler: () => void): Disposable;
}

export function createDocumentKindRegistry(
  /** The kind whose files the editor keeps, read at each call. */
  kept: () => string | null = () => null,
): DocumentKindRegistry {
  const byId = new Map<string, Api.DocumentKindContribution>();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const fn of [...listeners]) fn();
  };
  return {
    register(contribution) {
      const { id } = contribution;
      if (byId.has(id))
        throw new Error(`DocumentKindRegistry: id "${id}" already registered`);
      byId.set(id, contribution);
      // A module registers its kind while it is being activated, and a kind
      // is asked for its document as soon as it is known: not before the
      // module is ready to answer.
      queueMicrotask(() => {
        if (byId.get(id) === contribution) emit();
      });
      return {
        dispose() {
          if (byId.get(id) !== contribution) return;
          byId.delete(id);
          emit();
        },
      };
    },
    active: (id) => kept() === id,
    get: (id) => byId.get(id),
    list: () => Array.from(byId.values()),
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
  };
}
