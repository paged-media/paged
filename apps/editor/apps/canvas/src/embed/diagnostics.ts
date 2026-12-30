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
  /** An option, or a name in one (a region, a panel, a command, a theme
   *  token, a language), that the editor does not know: ignored. */
  | "unknownOption"
  /** An acknowledgement that names another request: ignored. */
  | "ackMismatch"
  /** A host action answered with something that says neither yes nor no
   *  (an acknowledgement without `accepted`): taken as no answer. */
  | "malformedAnswer"
  /** A host action threw. */
  | "hostActionFailed"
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
      code === "missingHandler" ||
      code === "jobRefused" ||
      code === "malformedAnswer" ||
      code === "hostActionFailed"
        ? "error"
        : "warning",
    message,
    ...(detail ? { detail } : {}),
  };
}

/** How an embedded editor is set up, checked before a customer sees it
 *  (`EditorHandle.diagnose`; a framed editor sends it to its host as it
 *  becomes ready, the `paged:report` message). */
export interface IntegrationReport {
  readonly transport: "direct" | "iframe";
  /** Whose messages the editor hears: `direct`, a mount on the host's own
   *  page, takes none; `originChecked`, a frame, hears its parent window
   *  on `parentOrigin` only, never a sibling frame on the same origin. */
  readonly messages: "direct" | "originChecked";
  /** The origin of the page that drives a framed editor. */
  readonly parentOrigin?: string;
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

/** What the customer reads on a host command's button. */
const HOST_COMMAND_TITLES: Readonly<Record<string, string>> = {
  submit: "Submit",
  close: "Close",
  back: "Back",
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
      const title = HOST_COMMAND_TITLES[action] ?? action;
      out.push(
        diagnostic(
          "missingHandler",
          `${title} has no host handler: the ${region} region shows ${item}, but the host gave no "${action}" action. Customers cannot finish this configuration.`,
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

/** What the report is made from: the editor's set-up as it runs. */
export interface ReportInput {
  readonly framed: boolean;
  readonly crossOriginIsolated: boolean;
  readonly engineFailed: boolean;
  readonly profile: string;
  readonly role: string;
  readonly storage: IntegrationReport["storage"];
  readonly regions: Parameters<typeof missingHandlers>[0];
  readonly actions: Readonly<Record<string, unknown>>;
  /** What the config names that the editor does not know. */
  readonly config?: readonly Diagnostic[];
  /** What the host's permissions report (an unknown permission). */
  readonly permissions: readonly Diagnostic[];
}

/** The integration report of an editor set up as `input` says. A framed
 *  editor's bridge adds the parent's origin before it is sent. */
export function integrationReport(input: ReportInput): IntegrationReport {
  const has = (name: string) => typeof input.actions[name] === "function";
  return {
    transport: input.framed ? "iframe" : "direct",
    messages: input.framed ? "originChecked" : "direct",
    crossOriginIsolated: input.crossOriginIsolated,
    engine: input.engineFailed ? "failed" : "ready",
    profile: input.profile,
    role: input.role,
    storage: input.storage,
    handlers: {
      save: has("save"),
      submit: has("submit"),
      submitStatus: has("submitStatus"),
      close: has("close"),
      back: has("back"),
      restart: has("restart"),
    },
    diagnostics: [
      ...(input.config ?? []),
      ...input.permissions,
      ...missingHandlers(input.regions, input.actions),
    ],
  };
}
