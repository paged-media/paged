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

import type { BundleHost } from "@paged-media/plugin-api";
import {
  serveTraceRequests,
  type TraceWorkerScope,
} from "../../src/trace-worker";
import type { TraceWorkerRequest } from "../../src/trace-engine";

/** One spawn, as the stand-in saw it. */
export interface SpawnRecord {
  module: string;
  name?: string;
  terminated: boolean;
  /** Every post TO the worker, with the transfer list it came with. */
  posts: { message: TraceWorkerRequest; transfer: Transferable[] }[];
}

/**
 * An in-memory stand-in for the worker REALM behind `host.workers`.
 *
 * What is real: the worker ENTRY (`serveTraceRequests`, unless a test
 * hands in a broken one) and, through it, the tracer wasm. What is stood
 * in for: the thread. Messages are delivered on a later task, and cloned
 * the way `postMessage` clones them — `structuredClone` WITH the transfer
 * list — so a transferred buffer is detached on the sender's side exactly
 * as it would be across a real worker boundary.
 */
export function standInWorkers(
  options: {
    serve?: (scope: TraceWorkerScope) => void;
    refuse?: string;
  } = {},
): { workers: BundleHost["workers"]; spawned: SpawnRecord[] } {
  const spawned: SpawnRecord[] = [];
  const workers: BundleHost["workers"] = {
    concurrency: () => 2,
    async spawn({ module, name }) {
      if (options.refuse) throw new Error(options.refuse);
      const record: SpawnRecord = {
        module,
        name,
        terminated: false,
        posts: [],
      };
      spawned.push(record);
      const listeners = new Set<(message: unknown) => void>();
      const scope: TraceWorkerScope = {
        onmessage: null,
        postMessage(message) {
          const copy = structuredClone(message);
          setTimeout(() => {
            if (!record.terminated) for (const l of [...listeners]) l(copy);
          }, 0);
        },
      };
      (options.serve ?? serveTraceRequests)(scope);
      return {
        post(message, transfer = []) {
          record.posts.push({
            message: message as TraceWorkerRequest,
            transfer,
          });
          const copy = structuredClone(message, { transfer });
          setTimeout(() => {
            if (!record.terminated) scope.onmessage?.({ data: copy });
          }, 0);
        },
        onMessage(handler) {
          listeners.add(handler);
          return { dispose: () => void listeners.delete(handler) };
        },
        allocateShared: () => null,
        terminate() {
          record.terminated = true;
          listeners.clear();
        },
      };
    },
  };
  return { workers, spawned };
}
