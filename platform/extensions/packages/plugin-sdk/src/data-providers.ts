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

import type {
  DataProviderHandle,
  DataProviderInfo,
  DataProviderRegistration,
  DataProviderSnapshot,
  Disposable,
} from "@paged-media/plugin-api";

import { toDisposable } from "./disposables.js";

/** The SHARED cross-plugin data-provider registry (D-09). The
 *  editor creates ONE (`createDataProviderRegistry`) and injects the SAME
 *  instance into every plugin host, so a provider plugin and a consumer plugin
 *  rendezvous through it. The per-plugin capability gate lives in the host
 *  surface; this backend is the neutral store + fan-out. */
export interface DataProviderBackend {
  register(registration: DataProviderRegistration): DataProviderHandle;
  discover(category?: string): readonly DataProviderInfo[];
  get(id: string): Promise<DataProviderSnapshot | null>;
  onDidChange(id: string, listener: (revision: string) => void): Disposable;
}

/** Build a shared in-memory data-provider registry (D-09). The editor holds ONE
 *  and injects it into every `createBundleHost` call as `options.dataProviders`;
 *  providers and consumers (different plugin hosts) meet through it. Reference
 *  implementation — an RPC/isolate host swaps a proxy with the same contract. */
export function createDataProviderRegistry(): DataProviderBackend {
  const providers = new Map<
    string,
    { reg: DataProviderRegistration; revision: string }
  >();
  const listeners = new Map<string, Set<(revision: string) => void>>();
  return {
    register(registration) {
      const { id } = registration;
      // Two providers under one id: consumers of the first would read the
      // second's rows without a word. The first stays; the author hears.
      if (providers.has(id)) {
        throw new Error(
          `plugin-api: data provider "${id}" is already registered — ` +
            `dispose the first one before registering another under its id, ` +
            `or choose an id of your own`,
        );
      }
      const entry = { reg: registration, revision: registration.revision };
      providers.set(id, entry);
      const live = () => providers.get(id) === entry;
      return {
        update(revision) {
          if (!live()) return;
          entry.revision = revision;
          for (const l of listeners.get(id) ?? []) l(revision);
        },
        dispose() {
          if (live()) providers.delete(id);
        },
      };
    },
    discover(category) {
      return [...providers.values()]
        .filter((e) => category === undefined || e.reg.category === category)
        .map((e) => ({
          id: e.reg.id,
          category: e.reg.category,
          schema: e.reg.schema,
          revision: e.revision,
        }));
    },
    async get(id) {
      const entry = providers.get(id);
      if (!entry) return null;
      const records = await entry.reg.getSnapshot();
      return { id, revision: entry.revision, records };
    },
    onDidChange(id, listener) {
      let set = listeners.get(id);
      if (!set) {
        set = new Set();
        listeners.set(id, set);
      }
      set.add(listener);
      return toDisposable(() => set.delete(listener));
    },
  };
}
