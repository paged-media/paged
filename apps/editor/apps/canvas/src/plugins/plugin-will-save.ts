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

// v66 — the host side of `host.document.onWillSave`
// (`document.onWillSave@1`). Save (.paged) runs every registered
// listener and waits for them BEFORE it asks the engine for the bytes,
// so a plugin that keeps an edit session outside the document (a raster
// stack, a spreadsheet's unflushed cells) can commit it first and the
// file holds what the user sees.
//
// A listener is bounded, not trusted: one that throws or hangs is named in
// the outcome, with its reason, and the others still run. It hangs when the
// engine has answered nothing for the whole limit: in a long document a
// listener's requests stand in line behind the panels' own, and one that is
// being served is not stuck. `CEILING` limits hold in any case. What happens then
// is the caller's to ask the person (`prepare-document.ts`, editor ADR
// 1257): a save never goes on without that work in silence.

export interface WillSaveEvent {
  format: "paged";
  /** Another open document takes the screen; nothing is written to a file
   *  (editor ADR 1250). */
  switching?: true;
}

type Listener = (e: WillSaveEvent) => Promise<void>;

export interface WillSaveOutcome {
  /** Plugin ids whose listener threw. */
  failed: string[];
  /** Plugin ids whose listener did not settle within the limit. */
  timedOut: string[];
  /** What the listeners that threw said. */
  reasons: string[];
}

export interface WillSaveRegistry {
  register(pluginId: string, listener: Listener): { dispose(): void };
  run(e: WillSaveEvent, timeoutMs?: number): Promise<WillSaveOutcome>;
  /** `answers`: how many answers the engine has given so far. */
  followEngine(answers: () => number): void;
  size(): number;
}

/** The longest wait, in limits: an engine that is never quiet does not
 *  keep a hung listener alive. */
const CEILING = 6;

export function createWillSaveRegistry(): WillSaveRegistry {
  let answers = () => 0;
  const entries = new Set<{ pluginId: string; listener: Listener }>();
  return {
    register(pluginId, listener) {
      const entry = { pluginId, listener };
      entries.add(entry);
      return { dispose: () => void entries.delete(entry) };
    },
    async run(e, timeoutMs = 10_000) {
      const outcome: WillSaveOutcome = {
        failed: [],
        timedOut: [],
        reasons: [],
      };
      await Promise.all(
        [...entries].map(async ({ pluginId, listener }) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<"timeout">((resolve) => {
            const wait = (seen: number, left: number) => {
              timer = setTimeout(() => {
                const now = answers();
                if (now === seen || left <= 1) resolve("timeout");
                else wait(now, left - 1);
              }, timeoutMs);
            };
            wait(answers(), CEILING);
          });
          try {
            const r = await Promise.race([listener(e), timeout]);
            if (r === "timeout") outcome.timedOut.push(pluginId);
          } catch (err) {
            // A plugin's failure is its own: the others finish, and the
            // outcome names it.
            outcome.failed.push(pluginId);
            const reason = err instanceof Error ? err.message : String(err);
            if (reason) outcome.reasons.push(reason);
          } finally {
            clearTimeout(timer);
          }
        }),
      );
      return outcome;
    },
    followEngine(count) {
      answers = count;
    },
    size: () => entries.size,
  };
}
