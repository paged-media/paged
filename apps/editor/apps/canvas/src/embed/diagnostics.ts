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

// What an embedded editor tells its integrator (editor ADR 1253; the
// brief's 14.11): a diagnostic says what went wrong and whose it is. A
// host-policy problem (a message the bridge refused, a region command with
// no handler, a permission it does not know, an acknowledgement of another
// request) is the integrator's; a document problem (a refused value, a
// document that does not open) is the customer's. They are kept apart, so
// a host never shows its customer a message meant for its developers.

/** What a diagnostic is about. */
export type DiagnosticCode =
  /** A message whose shape is wrong for its type: refused. */
  | "malformedMessage"
  /** A message of a type the bridge does not know: refused. */
  | "unknownMessage"
  /** The profile places a host command the host has no handler for:
   *  customers cannot finish (a Submit with no `actions.submit`). */
  | "missingHandler"
  /** A permission the editor does not know: ignored; it never enlarges
   *  what the editor offers. */
  | "unknownPermission"
  /** An acknowledgement that names another request: ignored. */
  | "ackMismatch"
  /** A host action did not answer in time. */
  | "hostTimeout"
  /** A job's document did not open, or its values were refused. */
  | "jobRefused";

export interface Diagnostic {
  readonly code: DiagnosticCode;
  /** `host`: the integration's (policy, handlers, messages); `document`:
   *  the job's document or values. */
  readonly scope: "host" | "document";
  readonly severity: "error" | "warning";
  readonly message: string;
  /** What it is about, as plain values (a message type, a field). */
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
}

export function diagnostic(
  code: DiagnosticCode,
  message: string,
  detail?: Diagnostic["detail"],
): Diagnostic {
  const document = code === "jobRefused";
  return {
    code,
    scope: document ? "document" : "host",
    severity:
      code === "missingHandler" || code === "jobRefused" ? "error" : "warning",
    message,
    ...(detail ? { detail } : {}),
  };
}

/** How an embedded editor is set up, checked before a customer sees it
 *  (`EditorHandle.diagnose`). */
export interface IntegrationReport {
  readonly transport: "direct" | "iframe";
  readonly crossOriginIsolated: boolean;
  /** The engine, its worker and its fonts answered. */
  readonly engine: "ready" | "failed";
  /** The profile's title, or its preset. */
  readonly profile: string;
  readonly role: string;
  /** Where settings are kept: `memory` and `none` keep nothing after the
   *  editor is gone. */
  readonly storage: "memory" | "local" | "none" | "host";
  /** The host actions the host answers. */
  readonly handlers: Readonly<
    Record<
      "save" | "submit" | "submitStatus" | "close" | "back" | "restart",
      boolean
    >
  >;
  /** What needs the integrator's attention; empty when nothing does. */
  readonly diagnostics: readonly Diagnostic[];
}

/** A region entry, as far as this check reads it. */
type Entry =
  | string
  | {
      readonly kind: string;
      readonly id?: string;
      readonly items?: readonly Entry[];
    };

/**
 * The host commands (`paged.host.submit`, …) a profile's regions place for
 * which the host supplied no action: a customer who reaches the end of the
 * form has no way to finish (the brief's 14.11, "Review has no host
 * handler").
 */
export function missingHandlers(
  regions: Readonly<
    Record<
      string,
      | { readonly kind: "list"; readonly items: readonly Entry[] }
      | { readonly kind: "all"; readonly append: readonly Entry[] }
      | null
    >
  >,
  actions: Readonly<Record<string, unknown>>,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const walk = (region: string, items: readonly Entry[]) => {
    for (const item of items) {
      if (typeof item !== "string") {
        if (item.items) walk(region, item.items);
        continue;
      }
      const m = /^paged\.host\.(.+)$/.exec(item);
      if (!m || seen.has(item)) continue;
      seen.add(item);
      const action = m[1]!;
      if (typeof actions[action] === "function") continue;
      out.push(
        diagnostic(
          "missingHandler",
          `The ${region} region shows ${item}, but the host has no "${action}" action: customers cannot finish this configuration.`,
          { region, command: item, action },
        ),
      );
    }
  };
  for (const [region, spec] of Object.entries(regions)) {
    if (!spec) continue;
    walk(region, spec.kind === "list" ? spec.items : spec.append);
  }
  return out;
}
