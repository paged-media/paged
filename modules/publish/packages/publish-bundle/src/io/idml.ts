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

// ADR-022 Phase 4 — paged.publish IDML interchange (the plugin-contributed
// importer + exporter that surface the engine's EXISTING IDML path through
// the plugin registry).
//
// Under ADR-022 Option A the engine (canvas-wasm) still performs the actual
// IDML parse/write via the out-of-repo adapter crates; this bundle does NOT
// re-implement IDML. It only routes the file/registry flow to the engine:
//
//   · The IMPORTER claims `.idml`: it hands the opened bytes to the isolate-
//     safe native-document door (`host.nativeDocument.open`), which loads the
//     package as the active document (the engine owns the IDML→native parse).
//     Capability-gated on `document.openNative@1`.
//
//   · The EXPORTER produces `.idml`: it reuses the engine's existing IDML
//     serializer through the `host.editor` escape hatch (`client.send`
//     `{ kind: "exportIdml" }` → `idmlExported`). This escape hatch is used
//     DELIBERATELY as a transitional bridge (see exportIdml below).

import { defineMessages, t } from "@paged-media/strings";
import type {
  BundleHost,
  Disposable,
  ImportRequest,
  ExportResult,
} from "@paged-media/plugin-api";

import { exportIdmlWithLosses } from "../commands";
import { lossDiagnostics } from "@paged-media/plugin-sdk";

export const IDML_IMPORTER_ID = "media.paged.publish.importer.idml";
/** The diagnostics key an IDML export's losses go under. */
export const IDML_EXPORT_DIAGNOSTICS = "media.paged.publish/export.idml";
export const IDML_EXPORTER_ID = "media.paged.publish.exporter.idml";
export const IDML_MIME = "application/vnd.adobe.indesign-idml-package";

// ---------------------------------------------------------- importer

/**
 * Import an opened `.idml` file by routing its bytes to the native-document
 * door — the engine performs the IDML→native parse and replaces the active
 * document (ADR-022 Option A: the engine owns the conversion; this bundle only
 * surfaces the registry entry). Capability-gated on `document.openNative@1`;
 * when the door isn't wired we warn and return rather than throw. Loading is
 * destructive, so a failure fails LOUD in the log (never a throw past the host
 * — the mutate-never-throws convention).
 */
async function importIdml(
  host: BundleHost,
  file: ImportRequest,
): Promise<void> {
  if (!host.supports("document.openNative@1")) {
    host.log.warn(
      `${IDML_IMPORTER_ID}: host predates document.openNative@1 — ${file.name} not opened`,
    );
    return;
  }
  try {
    await host.nativeDocument.open(file.bytes);
    host.log.info(
      `${IDML_IMPORTER_ID}: opened ${file.name} as the active document`,
    );
  } catch (err) {
    // The host asked before replacing an edited document and the user
    // kept it: an answer, not a failure.
    if ((err as { name?: unknown } | null)?.name === "AbortError") {
      host.log.info(
        `${IDML_IMPORTER_ID}: ${file.name} not opened — the user kept the open document`,
      );
      return;
    }
    host.log.error(
      `${IDML_IMPORTER_ID}: failed to open ${file.name} — ${String(err)}`,
    );
    // UX audit F-02, UXI-FIL-001: the failure is said where the user sees
    // it (extensions ADR 1107); the editor's loader lists it in Problems.
    host.notify({
      action: t(M.openAction, { name: file.name }),
      outcome: "recoverable-failure",
      reason: t(M.openFailed),
      documentChanged: false,
      detail: String(err),
      key: `open|${file.name}`,
    });
  }
}

// ---------------------------------------------------------- exporter

/**
 * Export the active document to IDML by reusing the engine's EXISTING IDML
 * serializer through the `host.editor` escape hatch (`client.send`
 * `{ kind: "exportIdml" }`). The engine owns the native→IDML conversion under
 * ADR-022 Option A, so the escape hatch is used DELIBERATELY here as a
 * transitional bridge — ADR-022 Phase 5 retires it once a first-class export
 * door (or the adapter-wasm path) lands. Returns null when the engine reports
 * anything other than a successful `idmlExported` reply (nothing to save).
 */
async function exportIdml(host: BundleHost): Promise<ExportResult | null> {
  const exported = host.document.activeId?.();
  try {
    // The typed command's path: the engine's losses become diagnostics there
    // (each with its code and the items it stood on) and the file is named
    // after the document.
    const { result: r, lost } = await exportIdmlWithLosses(host);
    for (const d of r.diagnostics)
      host.log.warn(
        `${IDML_EXPORTER_ID}: [${d.code}] ${d.message}` +
          (d.items?.length ? ` (${d.items.join(", ")})` : ""),
      );
    // What InDesign will not get, on the diagnostics channel as loss rows:
    // the host's compatibility report lists them (editor ADR 1222). They are
    // listed for the document on screen, so not once another is there.
    if (host.document.activeId?.() === exported)
      host.diagnostics.set(
        IDML_EXPORT_DIAGNOSTICS,
        lossDiagnostics(lost, { source: "idml" }),
      );
    return { bytes: r.bytes, fileName: r.fileName };
  } catch (err) {
    host.log.error(`${IDML_EXPORTER_ID}: export failed — ${String(err)}`);
    return null;
  }
}

// ------------------------------------------------------- registration

const M = defineMessages("publish.io", {
  idmlPackage: "IDML package",
  openAction: "open {name}",
  openFailed:
    "the file is damaged or uses something Paged cannot read; the open document is unchanged",
});

/** Register both the IDML importer and exporter through the K-2 doors,
 *  through the door every host has.
 *  Returns a Disposable dropping both. */
export function contributeIdmlIo(host: BundleHost): Disposable {
  const disposers: Disposable[] = [];
  disposers.push(
    host.contribute.importer({
      id: IDML_IMPORTER_ID,
      title: t(M.idmlPackage),
      extensions: [".idml"],
      mimeTypes: [IDML_MIME],
      import: (file) => importIdml(host, file),
    }),
  );
  disposers.push(
    host.contribute.exporter({
      id: IDML_EXPORTER_ID,
      title: t(M.idmlPackage),
      extension: ".idml",
      mimeType: IDML_MIME,
      export: () => exportIdml(host),
    }),
  );
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
