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

// Direct Layout 22.09 (ADR 1248, editor ADR 323) — All properties and
// bindings: where a value comes from, beside the value. The active row
// says its local value against what it would inherit, its source (a style,
// a default, or a data binding with its query and column), what a bound
// value resolves to, and its property path with a Copy button. The
// bindings on the selection are read from the data door (`data@1`); a read
// that fails says so and is never shown as "no bindings".

import { useEffect, useState } from "react";

import type {
  DataBindingInfo,
  DataEvaluation,
  DataService,
} from "@paged-media/plugin-api";
import {
  fieldValueStateOf,
  useCanvasClient,
  useDataRevision,
  useDataService,
  useObjectField,
  useObjectModel,
  usePropertyProvenance,
  withProvenance,
} from "@paged-media/shell";
import { onDocumentChange } from "@paged-media/client";
import { fieldStateText } from "@paged-media/panel-kit";
import { formatNumber } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.inspectorDetail", {
  localValue: "Local value",
  valueSource: "Value source",
  resolved: "Resolved value",
  path: "Property path",
  copy: "Copy",
  copied: "Copied",
  copyPath: "Copy the property path {path}",
  setHere: "Set here",
  noStanding: "Not reported for this selection",
  inherited: "Inherited",
  localOverride: "Local override",
  boundTo: "Bound to {query} · {column}",
  overrides:
    "A local edit stays as an override: the next refresh asks before replacing it.",
  firstRecord: "{value} at record 1",
  resolving: "Reading…",
  resolveFailed: "The data did not resolve: {reason}",
});

export type BindingsRead =
  | { state: "none" }
  | { state: "loading" }
  | { state: "failed"; reason: string }
  | { state: "ready"; list: readonly DataBindingInfo[] };

/** The data bindings whose target is one of `addresses` (the selector a
 *  binding keeps resolves to them), re-read when the data or the
 *  document changes. `none`: no data service binds here. */
export function useSelectionBindings(
  addresses: readonly string[],
): BindingsRead {
  const service = useDataService();
  const revision = useDataRevision();
  const model = useObjectModel();
  const client = useCanvasClient();
  const key = JSON.stringify(addresses);
  const reads = !!service?.bindings && addresses.length > 0;
  const [read, setRead] = useState<BindingsRead>({ state: "loading" });
  const [doc, setDoc] = useState(0);
  // Another selection: its bindings are not read yet.
  const [readFor, setReadFor] = useState(key);
  if (readFor !== key) {
    setReadFor(key);
    setRead({ state: "loading" });
  }
  useEffect(
    () => onDocumentChange(client, () => setDoc((n) => n + 1)),
    [client],
  );
  useEffect(() => {
    if (!service?.bindings || !model) return;
    const list = JSON.parse(key) as string[];
    if (list.length === 0) return;
    let cancelled = false;
    readBindingsOf(service, model.objects, list).then(
      (mine) => {
        if (!cancelled) setRead({ state: "ready", list: mine });
      },
      (err: unknown) => {
        if (!cancelled)
          setRead({
            state: "failed",
            reason: err instanceof Error ? err.message : String(err),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [service, model, key, revision, doc]);
  return reads ? read : { state: "none" };
}

/** The bindings whose target is one of `addresses`: named by it, or by a
 *  selector that resolves to it. */
async function readBindingsOf(
  service: DataService,
  objects: { query(selector: string): Promise<string[]> },
  addresses: readonly string[],
): Promise<DataBindingInfo[]> {
  const all = (await service.bindings?.()) ?? [];
  const mine: DataBindingInfo[] = [];
  for (const b of all) {
    if (!b.target) continue;
    if (addresses.includes(b.target)) {
      mine.push(b);
      continue;
    }
    const hits = await objects.query(b.target).catch(() => [] as string[]);
    if (hits.some((h) => addresses.includes(h))) mine.push(b);
  }
  return mine;
}

/** A binding's column as the author picked it: `[price]` reads `price`. */
export function columnOf(expr: string): string {
  const m = /^\[([^\]]+)\]$/.exec(expr.trim());
  return m ? m[1]! : expr;
}

type Resolved =
  | { state: "reading" }
  | { state: "value"; display: string }
  | { state: "failed"; reason: string };

/** What a binding's expression gives at the query's first record. */
function useResolved(binding: DataBindingInfo | null): Resolved | null {
  const service = useDataService();
  const revision = useDataRevision();
  const [out, setOut] = useState<Resolved | null>(null);
  const asks = !!binding && !!service?.evaluate;
  const key = binding ? `${binding.query}\u0000${binding.expr}` : "";
  // Another binding (or none): nothing read for it yet.
  const [outFor, setOutFor] = useState(key);
  if (outFor !== key) {
    setOutFor(key);
    setOut(asks ? { state: "reading" } : null);
  }
  useEffect(() => {
    if (!key || !service?.evaluate) return;
    const [query, expr] = key.split("\u0000") as [string, string];
    let cancelled = false;
    service.evaluate(query, expr, 0).then(
      (r: DataEvaluation) => {
        if (cancelled) return;
        setOut(
          r.error
            ? { state: "failed", reason: r.error }
            : { state: "value", display: r.display },
        );
      },
      (err: unknown) => {
        if (!cancelled)
          setOut({
            state: "failed",
            reason: err instanceof Error ? err.message : String(err),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [service, key, revision]);
  return asks ? (out ?? { state: "reading" }) : null;
}

const term = "text-[10.5px] text-muted-foreground";

/** The active row's detail: its standing, its source and its path. */
export function InspectorDetail({
  path,
  scope,
  bindings,
}: {
  path: string;
  scope: "element" | "content";
  bindings: BindingsRead;
}) {
  const strings = useStrings();
  const field = useObjectField({ path, scope });
  const provenance = usePropertyProvenance(path, {
    addresses: field.addresses,
    scope,
  });
  const standing = fieldValueStateOf(
    withProvenance(field.state, provenance),
    (v) => (typeof v === "number" ? `${formatNumber(v, 2)} pt` : String(v)),
  );
  const binding =
    bindings.state === "ready"
      ? (bindings.list.find((b) => b.path === path) ?? null)
      : null;
  const resolved = useResolved(binding);
  const [copied, setCopied] = useState(false);
  const local =
    standing === null
      ? field.state.state === "value"
        ? strings.t(M.setHere)
        : strings.t(M.noStanding)
      : fieldStateText(strings, standing);
  const source = binding
    ? strings.t(M.boundTo, {
        query: binding.query,
        column: columnOf(binding.expr),
      })
    : standing?.state === "inherited"
      ? strings.t(M.inherited)
      : standing?.state === "local"
        ? strings.t(M.localOverride)
        : local;
  return (
    <dl
      className="mt-1 grid grid-cols-[84px_1fr] gap-x-2 gap-y-[3px] rounded-[6px] px-2 py-[6px] text-[11px]"
      style={{ background: "var(--pg-muted)" }}
      data-inspector-detail={path}
    >
      <dt className={term}>{strings.t(M.localValue)}</dt>
      <dd data-inspector-standing={path}>{local}</dd>
      <dt className={term}>{strings.t(M.valueSource)}</dt>
      <dd>
        <span data-inspector-source={path}>{source}</span>
        {binding && (
          <span
            className="block text-[10.5px] text-muted-foreground"
            data-inspector-source-note=""
          >
            {strings.t(M.overrides)}
          </span>
        )}
      </dd>
      {binding && resolved && (
        <>
          <dt className={term}>{strings.t(M.resolved)}</dt>
          <dd data-inspector-resolved={path}>
            {resolved.state === "value"
              ? strings.t(M.firstRecord, { value: resolved.display })
              : resolved.state === "failed"
                ? strings.t(M.resolveFailed, { reason: resolved.reason })
                : strings.t(M.resolving)}
          </dd>
        </>
      )}
      <dt className={term}>{strings.t(M.path)}</dt>
      <dd className="flex items-center gap-2">
        <code className="pg-mono-meta break-all" data-inspector-path={path}>
          {path}
        </code>
        <button
          type="button"
          className="text-[10.5px] underline"
          data-inspector-copy={path}
          aria-label={strings.t(M.copyPath, { path })}
          onClick={() => {
            void navigator.clipboard?.writeText(path).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {strings.t(copied ? M.copied : M.copy)}
        </button>
      </dd>
    </dl>
  );
}
