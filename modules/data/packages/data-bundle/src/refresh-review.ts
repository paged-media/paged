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

// Data ADR 570: a refresh is reviewed before it is committed. The review is a
// read (each bound field, what it shows and what the data now says, through
// the engine's `preview_display`, which re-links nothing); the commit writes
// the values the user accepted in one step, keeps the text the user kept and
// leaves the rest for later. Keep mine is the engine's override (engine ADR
// 1387): the text, by the record's key, against the data's value, saved in
// the recipe, so every run resolves it and a later review asks again only
// when the data changed. `refreshFields`, the refresh without a review,
// writes what the engine resolves, the kept text included.

import { t as say } from "@paged-media/strings";
import { ENGINE } from "./messages";
import type { PlaceholderField } from "../../data-host-model/src";
import type { DataEngineLike } from "./engine";
import type { SessionDiagnostic } from "./session";

/** One binding's decision from the engine's `refresh_field_values`. */
type FieldRefreshOut =
  | { outcome: "value"; binding: string; value: string | null }
  | { outcome: "kept"; binding: string; status: string }
  | { outcome: "notVariable"; binding: string }
  | { outcome: "failed"; binding: string; error?: string };

type FieldWrite = {
  storyId: string;
  offset: number;
  key: string;
  value: string | null;
  variable?: string;
};

/** What a refresh would change for one binding. */
export interface RefreshProposal {
  binding: string;
  /** The record the field shows, when it is placed at one. */
  record?: number;
  current: string | null;
  incoming: string | null;
  /** The engine's sync state (`linked`, `stale`, `pinned`, `overridden`). */
  status: string | null;
  /** The user kept their text against this incoming value before. */
  kept: boolean;
  /** The user kept their text, and the data changed since. */
  changedSinceKept?: boolean;
}

export type RefreshDecision = "accept" | "keep" | "defer";

export interface RefreshReviewMethods {
  /** D-01 refresh loop: re-enumerate the document's fields, resolve each
   *  against its binding and write the CHANGED values back to front per
   *  story. A Pinned or Overridden binding is left alone (ADR 553); a kept
   *  text is what the engine resolves (engine ADR 1387). Every
   *  skip and failure lands in `diagnostics`. Returns the fields written. */
  refreshFields(): Promise<number>;
  /** Data ADR 570: what a refresh would change, binding by binding, without
   *  writing anything; null when the fields cannot be read. */
  reviewRefresh(): Promise<RefreshProposal[] | null>;
  /** Commit a reviewed refresh: write the accepted bindings' values (one
   *  step; an overridden or pinned one takes the source again), keep the
   *  kept ones (saved, proposed again when the source changes) and leave
   *  the deferred ones, and those not named, for later. Returns the fields
   *  written. */
  commitRefresh(
    decisions: Readonly<Record<string, RefreshDecision>>,
  ): Promise<number>;
}

export interface RefreshContext {
  engine(): Promise<DataEngineLike>;
  report(d: SessionDiagnostic): void;
  fields(
    source: SessionDiagnostic["source"],
  ): Promise<PlaceholderField[] | null>;
  kindOf(binding: string): string | undefined;
  shownRecord(binding: string): number | undefined;
  resolveFor(e: DataEngineLike, binding: string): unknown;
  syncStatus(e: DataEngineLike, binding: string): string | null;
  /** Mark the document written from the current data (ahead of a write). */
  markApplied(writing: boolean): Promise<void>;
  writeFields(
    source: SessionDiagnostic["source"],
    writes: readonly FieldWrite[],
  ): Promise<number>;
  acceptSource(binding: string): Promise<boolean>;
  /** The refresh is done: say `written` and `kept`. */
  done(written: number, kept: number): void;
  markDirty(): void;
}

const errText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** The record a field shows: where the key its binding keeps is now, else the
 *  one it is placed at. `null`: its key is gone or held twice. */
function recordShown(
  e: DataEngineLike,
  id: string,
  shownRecord: (id: string) => number | undefined,
): number | undefined | null {
  const placed = e.kept_placement?.(id) ?? null;
  if (placed?.kind === "unresolved") return null;
  return placed?.kind === "at" ? placed.record : shownRecord(id);
}

/** A data set gave these bindings another text: the text kept for the record
 *  each one shows (Keep mine) was replaced by the user and goes, or a later
 *  pass would write it over the set's. */
export function dropReplacedKept(
  e: DataEngineLike,
  ids: readonly string[],
  shownRecord: (id: string) => number | undefined,
): void {
  for (const id of ids) {
    const record = recordShown(e, id, shownRecord);
    if (record !== null) e.clear_override_at?.(id, record ?? 0);
  }
}

/** Re-resolve one variable binding at the record it shows and write its
 *  placed field(s): the single-binding half of `refreshFields`, for accept
 *  source, a changed locale and a changed display pattern. The caller decided
 *  the write is wanted (it does not read the sync state). Null when the
 *  fields could not be read. */
export function variableWriter(ctx: {
  engine(): Promise<DataEngineLike>;
  fields(binding: string): Promise<PlaceholderField[] | null>;
  resolveFor(e: DataEngineLike, binding: string): unknown;
  writeFields(writes: readonly FieldWrite[]): Promise<number>;
  report(d: SessionDiagnostic): void;
}): (id: string) => Promise<number | null> {
  return async (id) => {
    const e = await ctx.engine();
    const fields = await ctx.fields(id);
    if (fields === null) return null;
    let value: string | null;
    try {
      const lowered = ctx.resolveFor(e, id) as {
        kind?: string;
        text?: string;
        hidden?: boolean;
      } | null;
      if (lowered?.kind !== "variable") return 0;
      value = lowered.hidden ? null : (lowered.text ?? null);
    } catch (err) {
      ctx.report({
        level: "warn",
        source: "refresh",
        binding: id,
        message: `did not resolve: ${errText(err)}`,
      });
      return null;
    }
    const writes = fields
      .filter((f) => f.value !== value)
      .map((f) => ({
        storyId: f.storyId,
        offset: f.offset,
        key: id,
        value,
        ...(f.variable ? { variable: f.variable } : {}),
      }));
    return ctx.writeFields(writes);
  };
}

export function refreshReview(ctx: RefreshContext) {
  /** Each of our variable fields and its binding's value now, read only. */
  async function proposals(): Promise<{
    rows: RefreshProposal[];
    fields: PlaceholderField[];
  } | null> {
    const e = await ctx.engine();
    const fields = await ctx.fields("refresh");
    if (fields === null) return null;
    const ours = fields.filter((f) => ctx.kindOf(f.key) === "variable");
    const rows: RefreshProposal[] = [];
    const seen = new Set<string>();
    for (const f of ours) {
      if (seen.has(f.key)) continue;
      seen.add(f.key);
      const record = recordShown(e, f.key, ctx.shownRecord);
      if (record === null) continue; // the issues say why
      let incoming: string | null;
      try {
        if (typeof e.preview_display !== "function") return null;
        incoming =
          (e.preview_display(f.key, record ?? 0) as string | null) ?? null;
      } catch (err) {
        ctx.report({
          level: "warn",
          source: "refresh",
          binding: f.key,
          message: `did not resolve — the field keeps its value: ${errText(err)}`,
        });
        continue;
      }
      if (incoming === f.value) continue;
      const kept = e.override_state?.(f.key, record ?? 0)?.state;
      rows.push({
        binding: f.key,
        ...(record !== undefined ? { record } : {}),
        current: f.value,
        incoming,
        status: ctx.syncStatus(e, f.key),
        kept: kept === "applies",
        ...(kept === "conflict" ? { changedSinceKept: true } : {}),
      });
    }
    return { rows, fields: ours };
  }

  const methods: RefreshReviewMethods = {
    async refreshFields() {
      let e: DataEngineLike;
      try {
        e = await ctx.engine();
      } catch (err) {
        ctx.report({
          level: "error",
          source: "refresh",
          message: `engine unavailable: ${errText(err)}`,
        });
        return 0;
      }
      const fields = await ctx.fields("refresh");
      if (fields === null) return 0;
      const writes: FieldWrite[] = [];
      // Resolve each binding once, however many copies of its field exist —
      // all of them in ONE engine call when the wasm has it.
      const resolved = new Map<
        string,
        { value: string | null } | "kept" | "failed" | "same"
      >();
      const ours = fields.filter((f) => ctx.kindOf(f.key) === "variable");
      // A field placed by a dropped record, or stepped to a record by the
      // preview, resolves at its record (below).
      const atZero = ours.filter((f) => ctx.shownRecord(f.key) === undefined);
      if (typeof e.refresh_field_values === "function" && atZero.length > 0) {
        let decided: FieldRefreshOut[] = [];
        try {
          decided =
            (e.refresh_field_values([...new Set(atZero.map((f) => f.key))]) as
              FieldRefreshOut[] | null) ?? [];
        } catch (err) {
          ctx.report({
            level: "error",
            source: "refresh",
            message: `the engine could not resolve the fields: ${errText(err)}`,
          });
          return 0;
        }
        for (const d of decided) {
          if (d.outcome === "value")
            resolved.set(d.binding, { value: d.value ?? null });
          else if (d.outcome === "kept") resolved.set(d.binding, "kept");
          else if (d.outcome === "notVariable") resolved.set(d.binding, "same");
          else {
            ctx.report({
              level: "warn",
              source: "refresh",
              binding: d.binding,
              message: `did not resolve — the field keeps its value: ${d.error ?? "unknown error"}`,
            });
            resolved.set(d.binding, "failed");
          }
        }
      }
      for (const f of ours) {
        let r = resolved.get(f.key);
        if (r === undefined) {
          const status = ctx.syncStatus(e, f.key);
          if (status === "pinned" || status === "overridden") {
            r = "kept";
          } else {
            try {
              const lowered = ctx.resolveFor(e, f.key) as {
                kind?: string;
                text?: string;
                hidden?: boolean;
              } | null;
              r =
                lowered?.kind === "variable"
                  ? { value: lowered.hidden ? null : (lowered.text ?? null) }
                  : { value: f.value };
            } catch (err) {
              ctx.report({
                level: "warn",
                source: "refresh",
                binding: f.key,
                message: `did not resolve — the field keeps its value: ${errText(err)}`,
              });
              r = "failed";
            }
          }
          resolved.set(f.key, r);
        }
        if (r === "kept" || r === "failed" || r === "same") continue;
        if (r.value === f.value) continue; // minimal: only changed → a write
        writes.push({
          storyId: f.storyId,
          offset: f.offset,
          key: f.key,
          value: r.value,
          ...(f.variable ? { variable: f.variable } : {}),
        });
      }
      // The document is now written from these results: the row diff's
      // "before", marked ahead of the write that carries its label.
      await ctx.markApplied(writes.length > 0);
      const written = await ctx.writeFields("refresh", writes);
      const left = [...resolved.values()].filter((r) => r === "kept").length;
      ctx.done(written, left);
      return written;
    },

    async reviewRefresh() {
      return (await proposals())?.rows ?? null;
    },

    async commitRefresh(decisions) {
      const found = await proposals();
      if (!found) return 0;
      const e = await ctx.engine();
      const writes: FieldWrite[] = [];
      let written = 0;
      let keptNow = 0;
      for (const p of found.rows) {
        const decision = decisions[p.binding] ?? "defer";
        if (decision === "keep") {
          if (typeof e.set_override_at !== "function") {
            ctx.report({
              level: "warn",
              source: "refresh",
              binding: p.binding,
              message: say(ENGINE.outdated),
            });
            continue;
          }
          e.set_override_at(
            p.binding,
            p.record ?? 0,
            p.current ?? "",
            "review",
          );
          keptNow++;
          ctx.markDirty();
          continue;
        }
        if (decision !== "accept") continue;
        if (e.clear_override_at?.(p.binding, p.record ?? 0)) ctx.markDirty();
        if (p.status === "pinned" || p.status === "overridden") {
          // The source again: relinked and written by the sync review.
          if (await ctx.acceptSource(p.binding)) written++;
          continue;
        }
        for (const f of found.fields.filter((f) => f.key === p.binding))
          writes.push({
            storyId: f.storyId,
            offset: f.offset,
            key: f.key,
            value: p.incoming,
            ...(f.variable ? { variable: f.variable } : {}),
          });
      }
      await ctx.markApplied(writes.length > 0);
      written += await ctx.writeFields("refresh", writes);
      ctx.done(written, keptNow);
      return written;
    },
  };

  return { methods };
}
