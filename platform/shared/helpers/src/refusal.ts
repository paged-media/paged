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

// The engine's template-policy refusal, and its sentence for an operation it
// did not make, read from their typed form: one reader (the single-owner
// ratchet's `refusal-debug-text` rule).
//
// The engine refuses a write the session's role may not make with the
// contract's `WorkerError` `{ kind: "notPermitted", details: { permission,
// target } }` (plugin-api wire.d.ts, engine ADR 1001), and a batch whose
// child is refused answers with the child's typed error (paged-canvas
// model/apply.rs). A bundle meets it inside the envelopes the host wraps
// it in:
//
//   - `host.document.mutate` → `MutationOutcome` `{ applied: false, error }`,
//     where `error` is the `mutationFailed` payload `{ error: WorkerError }`
//     (or the bare `WorkerError`, from a host that unwraps it);
//   - `host.objects.set` / `batch` → `ObjectWriteResult`, whose `outcome` is
//     that `MutationOutcome` and whose `reason` is the same error as JSON;
//   - a reason that is only text with the error's JSON in it (data's
//     property lane: "the host refused the apply: {…}"), or an `Error`
//     whose message or cause carries it.
//
// Text holding no JSON object yields null. Nothing reads the error's Rust
// `Debug` print: since engine ADR 1001 no path delivers a policy refusal
// only as that text.

/** What the template policy withheld: the permission (`text.edit`) and
 *  what it was asked of (`story u12`, `item u7`, `the document`). */
export interface PolicyRefusal {
  permission: string;
  target: string;
}

/** How deep the envelopes nest at most (an object write result → its
 *  outcome → the `mutationFailed` payload → the error, with room). */
const MAX_DEPTH = 8;

/** The envelope fields a refusal travels in, in the order they are read. */
const ENVELOPE = ["outcome", "error", "payload", "reason", "message", "cause"];

/** The typed `notPermitted` refusal in `value`, whatever the host's
 *  mutate or batch call answered or rejected with; null when `value`
 *  holds none (another refusal, or no refusal). */
export function policyRefusal(value: unknown): PolicyRefusal | null {
  return find(value, 0, ({ kind, details }) => {
    if (kind !== "notPermitted") return undefined;
    const d = details as { permission?: unknown; target?: unknown } | null;
    return typeof d?.permission === "string" && typeof d.target === "string"
      ? { permission: d.permission, target: d.target }
      : null;
  });
}

/** The engine's sentence for an operation it did not make, without the
 *  operation's name; null when `value` holds none. */
export function refusalWords(value: unknown): string | null {
  return find(value, 0, ({ kind, details }) => {
    if (kind !== "notImplemented") return undefined;
    const what = (details as { what?: unknown } | null)?.what;
    return typeof what === "string"
      ? what.replace(/^[a-z][A-Za-z]*: /, "")
      : null;
  });
}

/** Did the engine answer that no document is open? */
export const isNoDocument = (value: unknown): boolean =>
  find(value, 0, ({ kind }) => (kind === "noDocument" ? true : undefined)) ===
  true;

/** What `read` makes of the error inside `value`'s envelopes: undefined from
 *  it looks further in. */
function find<T>(
  value: unknown,
  depth: number,
  read: (error: Record<string, unknown>) => T | null | undefined,
): T | null {
  if (value == null || depth > MAX_DEPTH) return null;
  if (typeof value === "string") return fromText(value, depth, read);
  if (typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  const here = read(o);
  if (here !== undefined) return here;
  // An `Error`'s message and cause are not enumerable: read by name.
  for (const key of ENVELOPE) {
    const found = find(o[key], depth + 1, read);
    if (found) return found;
  }
  return null;
}

/** The refusal in the first JSON object `text` holds (from its first
 *  `{` to its last `}`, then from each later `{`). */
function fromText<T>(
  text: string,
  depth: number,
  read: Parameters<typeof find<T>>[2],
): T | null {
  const end = text.lastIndexOf("}");
  for (let at = text.indexOf("{"); at >= 0 && at < end;) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(at, end + 1));
    } catch {
      at = text.indexOf("{", at + 1);
      continue;
    }
    return find(parsed, depth + 1, read);
  }
  return null;
}
