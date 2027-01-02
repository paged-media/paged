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

// The doors to files (K-2 / S-06; editor ADR 1266): `contribute.importer`,
// `contribute.exporter` and `contribute.documentKind`. Each mirrors
// `command`: a namespaced id the manifest lists, routed to the shell's
// registry. The registries are OPTIONAL on the handle (a host that has not
// wired one stays assignable): without it the door warns and registers
// nothing; the headless harness records instead, so conformance can assert
// what a bundle registered.

import type {
  ContributionSurface,
  Disposable,
  PagedEditor,
  PluginManifest,
} from "@paged-media/plugin-api";

/** What the doors borrow from the bundle host that opens them. */
export interface FileDoorHost {
  /** What the manifest declares. */
  declared: PluginManifest["contributes"];
  /** Throws unless `id` is under the bundle's namespace. */
  assertNamespaced(id: string, kind: string): void;
  /** Refuses a contribution the manifest does not declare. */
  requireDeclared(declared: boolean, door: string, hint: string): void;
  /** The editor's shell registries, read at each call. */
  registries(): PagedEditor["registries"];
  /** Keeps a registration with the bundle's other disposables. */
  add(registration: Disposable): Disposable;
  registersNothing(door: string, why: string): Disposable;
}

export type FileDoors = Pick<
  ContributionSurface,
  "importer" | "exporter" | "documentKind"
>;

/** The three doors of one bundle host. */
export function createFileDoors(host: FileDoorHost): FileDoors {
  const door =
    <C extends { id: string }>(
      name: keyof FileDoors,
      list: "importers" | "exporters" | "documentKinds",
      registry: () => { register(c: C): Disposable } | undefined,
      without: string,
    ) =>
    (c: C): Disposable => {
      host.assertNamespaced(c.id, name);
      host.requireDeclared(
        host.declared?.[list]?.includes(c.id) ?? false,
        `contribute.${name}`,
        `contributes.${list}[] must include "${c.id}"`,
      );
      const reg = registry();
      return reg
        ? host.add(reg.register(c))
        : host.registersNothing(`contribute.${name}`, without);
    };
  const documentKind = door(
    "documentKind",
    "documentKinds",
    () => host.registries().documentKinds,
    "the host keeps Paged documents only",
  );
  return {
    importer: door(
      "importer",
      "importers",
      () => host.registries().importers,
      "the host opens no files through plugins",
    ),
    exporter: door(
      "exporter",
      "exporters",
      () => host.registries().exporters,
      "the host exports no files through plugins",
    ),
    documentKind: (kind) => {
      const registered = documentKind(kind);
      return {
        active: host.registries().documentKinds?.active?.(kind.id) ?? false,
        dispose: () => registered.dispose(),
      };
    },
  };
}
