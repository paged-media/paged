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

// Text kept in one record of what shows many (engine ADR 1387, data ADR 571):
// a repeated group's copy, a catalogue's page, a table's row, a record
// flow's. The engine answers what such a thing shows of a record field by
// field (`shown_record`), keeps a text by the record's key in the recipe
// (`set_override_at` with a field) and puts it wherever the data's would go,
// in the editor and headless alike. What stays here: which thing and which
// record the selection names, and making the output again once a text is kept
// or dropped. A kept text whose data changed since is one of the issues.

import type { BundleHost, DataIssue, ElementId } from "@paged-media/plugin-api";
import { t as tr } from "@paged-media/strings";

import { BINDING_KEY, parseEnvelope } from "../../data-host-model/src";
import type { CatalogueResult } from "./catalogue";
import type { DataEngineLike, ShownRecord } from "./engine";
import { labelledElements, type LabelledElement } from "./labels";
import { KEPT } from "./messages";
import type { RepeatOptions, RepeatResult } from "./repeat";

export type ShownKind = "repeat" | "catalogue" | "table" | "recordFlow";

/** A record of what the selection shows many of. */
export interface ShownSelection extends ShownRecord {
  /** The repeated group, the template page or the binding. */
  name: string;
  kind: ShownKind;
}

export interface KeptTextMethods {
  /** What the selected items show of one record, field by field: the
   *  record a copy was made for, else `record`, else the first. Null when
   *  the selection shows no records of a query. */
  shownRecordAt(
    ids: readonly ElementId[],
    record?: number,
  ): Promise<ShownSelection | null>;
  /** Keep `value` in a field of one record instead of the data's (null: the
   *  data's again) and make the output again: saved with the document, by
   *  the record's key. */
  keepShownText(o: {
    name: string;
    record: number;
    field: string;
    value: string | null;
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
}

/** What the lane reads of the session, by the session's own names. */
export interface KeptTextContext {
  host: BundleHost;
  ensureEngine(): Promise<DataEngineLike>;
  kindOf(binding: string): string | undefined;
  session(): {
    placements(): Promise<readonly { binding: string; address: string }[]>;
    lowerBinding(id: string): Promise<void>;
    repeatWithData(o: RepeatOptions): Promise<RepeatResult>;
    runCatalogue(o: { page: string }): Promise<CatalogueResult>;
    flushPersist(): Promise<void>;
  };
  markDirty(): void;
}

type Layout = RepeatOptions;
type TreeNode = Parameters<typeof labelledElements>[0][number];
interface Found {
  name: string;
  kind: ShownKind;
  key?: Record<string, unknown>;
  record?: number;
}

const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

const layoutsOf = (e: DataEngineLike): Layout[] =>
  ((e.layouts?.() ?? []) as Layout[]).filter((l) => l.group && l.query);

/** The selected nodes of the scene tree, each with all it holds. */
function selectedIn(
  nodes: readonly TreeNode[],
  ids: ReadonlySet<string>,
): TreeNode[] {
  return nodes.flatMap((n) =>
    typeof n.id?.id === "string" && ids.has(n.id.id)
      ? [n]
      : selectedIn(n.children ?? [], ids),
  );
}

/** The repeated copy one of `items` belongs to, as its stamp says. */
function copyOf(items: readonly LabelledElement[]): Found | null {
  for (const { data } of items)
    if (data?.kind === "repeat" && typeof data.layout === "string")
      return {
        name: data.layout,
        kind: "repeat",
        ...(data.key ? { key: data.key as Record<string, unknown> } : {}),
        ...(typeof data.record === "number" ? { record: data.record } : {}),
      };
  return null;
}

/** The catalogue page one of `items` is on: each copy of the template page
 *  shows the next record. */
async function pageOf(
  host: BundleHost,
  items: readonly LabelledElement[],
): Promise<Found | null> {
  const first = items[0]?.element;
  if (!first) return null;
  const [geometry] = await host.document.elementGeometry([first]);
  if (!geometry?.pageId) return null;
  const pages = await host.document.collection<{
    selfId: string;
    pluginMetadata?: { key: string; value: string }[];
  }>("pages");
  const template = (p: (typeof pages)[number]): string | null => {
    const label = p.pluginMetadata?.find((m) => m.key === BINDING_KEY);
    const data = label ? parseEnvelope(label.value)?.data : null;
    const of = (data as { catalogue?: unknown } | null)?.catalogue;
    return typeof of === "string" ? of : null;
  };
  const name = template(
    pages.find((p) => p.selfId === geometry.pageId) ?? { selfId: "" },
  );
  if (!name) return null;
  const made = pages.filter((p) => template(p) === name).map((p) => p.selfId);
  return {
    name,
    kind: "catalogue",
    record: Math.max(0, made.indexOf(geometry.pageId)),
  };
}

export function keptTexts(ctx: KeptTextContext): KeptTextMethods {
  /** What the selection shows many records of. */
  async function find(
    e: DataEngineLike,
    ids: readonly ElementId[],
  ): Promise<Found | null> {
    const wanted = new Set(ids.map((i) => String(i.id)));
    const tree = (await ctx.host.document.tree()) as readonly TreeNode[];
    const items = labelledElements(selectedIn(tree, wanted));
    const copy = copyOf(items);
    if (copy) return copy;
    const template = layoutsOf(e).find((l) => wanted.has(l.group));
    if (template) return { name: template.group, kind: "repeat" };
    const at = new Set(items.map((i) => `${i.element.kind}:${i.element.id}`));
    for (const p of await ctx.session().placements()) {
      const kind = ctx.kindOf(p.binding);
      if (at.has(p.address) && (kind === "table" || kind === "recordFlow"))
        return { name: p.binding, kind };
    }
    return await pageOf(ctx.host, items);
  }

  /** Make what `name` shows again, or why it could not be. */
  async function again(
    e: DataEngineLike,
    name: string,
  ): Promise<string | null> {
    const session = ctx.session();
    const layout = layoutsOf(e).find((l) => l.group === name);
    if (layout) {
      const r = await session.repeatWithData(layout);
      return r.ok ? null : (r.error ?? "");
    }
    const kind = ctx.kindOf(name);
    if (kind === "table" || kind === "recordFlow") {
      await session.lowerBinding(name);
      await session.flushPersist();
      return null;
    }
    const r = await session.runCatalogue({ page: name });
    await session.flushPersist();
    return r.ok ? null : r.message;
  }

  return {
    async shownRecordAt(ids, record) {
      if (ids.length === 0) return null;
      const e = await ctx.ensureEngine();
      if (typeof e.shown_record !== "function") return null;
      const found = await find(e, ids);
      if (!found) return null;
      try {
        const first = e.shown_record(found.name, 0);
        let at = record ?? found.record ?? 0;
        // A copy's key says its record, wherever the record is now.
        if (record === undefined && found.key && e.record_for_key)
          at = e.record_for_key(first.query, found.key);
        const shown = at === 0 ? first : e.shown_record(found.name, at);
        return { ...shown, name: found.name, kind: found.kind };
      } catch {
        // Not made by this recipe, or its record is gone.
        return null;
      }
    },

    async keepShownText({ name, record, field, value }) {
      const e = await ctx.ensureEngine();
      try {
        if (value === null) e.clear_override_at?.(name, record, field);
        else if (e.set_override_at)
          e.set_override_at(name, record, value, "review", field);
        ctx.markDirty();
        const refused = await again(e, name);
        return refused === null
          ? { ok: true }
          : { ok: false, reason: tr(KEPT.notMade, { reason: refused }) };
      } catch (err) {
        return { ok: false, reason: errText(err) };
      }
    },
  };
}

/** The record a repeated copy shows now, by the key of its stamp. */
function recordOfCopy(
  engine: DataEngineLike,
  query: string,
  data: Record<string, unknown>,
): number | null {
  if (!data.key || !engine.record_for_key) return null;
  try {
    return engine.record_for_key(query, data.key as Record<string, unknown>);
  } catch {
    return null;
  }
}

/** The kept texts whose data changed since, each an issue to review, at the
 *  copy it stands in where that is one. The document is read only when
 *  there is one. */
export async function keptTextIssues(
  engine: DataEngineLike,
  host: BundleHost,
): Promise<DataIssue[]> {
  const conflicts = engine.kept_conflicts?.() ?? [];
  if (conflicts.length === 0) return [];
  let elements: LabelledElement[] = [];
  try {
    elements = labelledElements(
      (await host.document.tree()) as readonly TreeNode[],
    );
  } catch {
    // Without the tree an issue names its record and no page item.
  }
  return conflicts.map((c) => {
    const copy = elements.find(
      ({ data }) =>
        data?.kind === "repeat" &&
        data.layout === c.binding &&
        recordOfCopy(engine, c.query, data) === c.record,
    )?.element;
    return {
      kind: "error",
      severity: "error",
      message: tr(KEPT.changed, {
        field: c.field,
        record: c.named,
        text: c.value,
        was: c.source ?? "",
        now: c.now ?? "",
      }),
      binding: c.binding,
      ...(copy ? { address: `${copy.kind}:${String(copy.id)}` } : {}),
    } as DataIssue;
  });
}
