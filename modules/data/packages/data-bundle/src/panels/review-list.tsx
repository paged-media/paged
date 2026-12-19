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
// Editor ADR 1245 — the review list, at the top of the data workspace's
// Validate: what a refresh would change (data ADR 570, `reviewRefresh`) and
// what the placed content may get wrong (data ADR 564, the data door's
// `issues`), in one list grouped by cause, record, field or page. Show
// selects the frame and goes to its page; the list keeps its grouping and
// the item last shown while the user leaves Validate to fix it, so they
// come back to the same place. Reads only: the decisions stay in the
// refresh review below it.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import type { BundleHost, DataIssue, ElementId } from "@paged-media/plugin-api";
import {
  FieldSelect,
  space,
  status as statusColor,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { REVIEW_LIST as M } from "../messages";
import { elementOfAddress } from "../property-session";
import type { DataSourceSession } from "../session";

export type ReviewGroup = "cause" | "record" | "field" | "page";

type Translate = (
  key: string,
  params?: Readonly<Record<string, string | number>>,
) => string;

/** Where the user is in the list: kept by the workspace across steps. */
export interface ReviewPosition {
  group: ReviewGroup;
  /** The item last shown. */
  at: string | null;
}

type Cause = DataIssue["kind"] | "change";

export interface ReviewItem {
  key: string;
  cause: Cause;
  severity: DataIssue["severity"];
  message: string;
  binding?: string;
  address?: string;
  /** 0-based. */
  record?: number;
  /** The page's label, when the item is on one. */
  page?: string;
}

const CAUSE: Record<Cause, string> = {
  change: M.causeChange,
  overset: M.causeOverset,
  missingAsset: M.causeMissingAsset,
  lowResolution: M.causeLowResolution,
  emptyValue: M.causeEmptyValue,
  error: M.causeError,
  unplacedRecords: M.causeUnplaced,
};
const ORDER: Cause[] = [
  "error",
  "overset",
  "missingAsset",
  "unplacedRecords",
  "lowResolution",
  "emptyValue",
  "change",
];

/** Each page item's page label, from one read of the scene tree. */
async function pagesOf(host: BundleHost): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let roots: Awaited<ReturnType<BundleHost["document"]["tree"]>> = [];
  try {
    roots = await host.document.tree();
  } catch {
    return out;
  }
  const walk = (
    nodes: readonly (typeof roots)[number][],
    page: string | null,
  ): void => {
    for (const n of nodes) {
      // The scene tree names a page "Page" (SceneTreeNode.kind), as merge.ts
      // and relower.ts read it.
      const here = n.kind === "Page" ? n.label : page;
      if (here !== null && n.id && typeof n.id.id === "string")
        out.set(`${n.id.kind}:${n.id.id}`, here);
      walk(n.children ?? [], here);
    }
  };
  walk(roots, null);
  return out;
}

/** The review's items: the refresh's proposals, then the issues. */
export async function readReview(
  host: BundleHost,
  session: DataSourceSession,
  t: Translate,
): Promise<ReviewItem[]> {
  const [proposals, issues, placed, pages] = await Promise.all([
    session.reviewRefresh().catch(() => null),
    (session.dataDoor().service.issues?.() ?? Promise.resolve([])).catch(
      () => [] as readonly DataIssue[],
    ),
    session.placements?.().catch(() => []) ?? Promise.resolve([]),
    pagesOf(host),
  ]);
  const placedAt = new Map<string, string>();
  for (const p of placed)
    if (!placedAt.has(p.binding)) placedAt.set(p.binding, p.address);
  const items: ReviewItem[] = [];
  for (const p of proposals ?? []) {
    const address = placedAt.get(p.binding);
    items.push({
      key: `change|${p.binding}|${p.record ?? ""}`,
      cause: "change",
      severity: "info",
      message: t(M.change, {
        binding: p.binding,
        current: p.current ?? "",
        incoming: p.incoming ?? "",
      }),
      binding: p.binding,
      ...(address ? { address } : {}),
      ...(p.record === undefined ? {} : { record: p.record }),
    });
  }
  for (const i of issues) {
    const address = i.address ?? (i.binding && placedAt.get(i.binding));
    items.push({
      key: `${i.kind}|${i.binding ?? ""}|${address ?? ""}|${i.record ?? ""}`,
      cause: i.kind,
      severity: i.severity,
      message: i.message,
      ...(i.binding ? { binding: i.binding } : {}),
      ...(address ? { address } : {}),
      ...(i.record === undefined ? {} : { record: i.record }),
    });
  }
  for (const item of items) {
    const page = item.address && pages.get(item.address);
    if (page) item.page = page;
  }
  return items;
}

/** The items in groups, in a stable order. */
export function groupReview(
  items: readonly ReviewItem[],
  group: ReviewGroup,
  t: Translate,
): { key: string; label: string; items: ReviewItem[] }[] {
  const of = (i: ReviewItem): [string, string] => {
    switch (group) {
      case "cause":
        return [
          String(ORDER.indexOf(i.cause)).padStart(2, "0"),
          t(CAUSE[i.cause]),
        ];
      case "record":
        return i.record === undefined
          ? ["~", t(M.noRecord)]
          : [
              String(i.record).padStart(9, "0"),
              t(M.record, { n: i.record + 1 }),
            ];
      case "field":
        return i.binding ? [i.binding, i.binding] : ["~", t(M.noField)];
      case "page":
        return i.page ? [i.page, i.page] : ["~", t(M.noPage)];
    }
  };
  const groups = new Map<
    string,
    { key: string; label: string; items: ReviewItem[] }
  >();
  for (const i of items) {
    const [key, label] = of(i);
    const g = groups.get(key) ?? { key, label, items: [] };
    g.items.push(i);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) =>
    a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
}

export function ReviewList({
  host,
  session,
  position,
  onPosition,
}: {
  host: BundleHost;
  session: DataSourceSession;
  position: ReviewPosition;
  onPosition(position: ReviewPosition): void;
}): ReactElement {
  const { t } = useStrings();
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void readReview(host, session, t).then((found) => {
      if (live) setItems(found);
    });
    return () => {
      live = false;
    };
  }, [host, session, t, round]);

  async function show(item: ReviewItem) {
    onPosition({ ...position, at: item.key });
    const el: ElementId | null = item.address
      ? elementOfAddress(item.address)
      : null;
    if (!el) return;
    if (host.supports("viewport.pages@1")) {
      const [g] = await host.document.elementGeometry([el]);
      if (g?.pageId) await host.viewport.goToPage(g.pageId);
    }
    await host.selection.set([el]);
  }

  const groups = items ? groupReview(items, position.group, t) : [];
  return (
    <section style={wrap} data-data-review aria-label={t(M.title)}>
      <div style={row}>
        <strong title={t(M.titleHint)}>{t(M.title)}</strong>
        <label style={row}>
          {t(M.groupBy)}
          <FieldSelect
            data-data-review-group
            value={position.group}
            onChange={(e) =>
              onPosition({ ...position, group: e.target.value as ReviewGroup })
            }
          >
            <option value="cause">{t(M.byCause)}</option>
            <option value="record">{t(M.byRecord)}</option>
            <option value="field">{t(M.byField)}</option>
            <option value="page">{t(M.byPage)}</option>
          </FieldSelect>
        </label>
        <button
          type="button"
          data-data-review-check
          onClick={() => {
            setItems(null);
            setRound(round + 1);
          }}
        >
          {t(M.checkAgain)}
        </button>
      </div>
      {items === null ? (
        <p style={note}>{t(M.checking)}</p>
      ) : items.length === 0 ? (
        <p style={note} data-data-review-clear>
          {t(M.clear)}
        </p>
      ) : (
        <>
          <p style={note} data-data-review-count aria-live="polite">
            {t(M.count, { count: items.length })}
          </p>
          {groups.map((g) => (
            <div
              key={g.key}
              role="group"
              aria-label={g.label}
              data-data-review-section={g.label}
            >
              <strong style={{ fontSize: 12 }}>
                {g.label} ({g.items.length})
              </strong>
              <ul style={list}>
                {g.items.map((i) => (
                  <li
                    key={i.key}
                    style={{
                      ...row,
                      ...(i.key === position.at ? current : {}),
                    }}
                    data-data-review-item={i.cause}
                    aria-current={i.key === position.at ? "true" : undefined}
                  >
                    <span
                      style={{
                        ...dot,
                        background:
                          i.severity === "error"
                            ? statusColor.error
                            : i.severity === "warning"
                              ? statusColor.warn
                              : "var(--pg-muted-fg)",
                      }}
                      aria-hidden
                    />
                    <span style={{ flex: "1 1 160px", minWidth: 0 }}>
                      {i.message}
                    </span>
                    <button
                      type="button"
                      data-data-review-show
                      disabled={!i.address}
                      title={i.address ? undefined : t(M.nowhere)}
                      onClick={() => void show(i)}
                    >
                      {t(M.show)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

const wrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
};
const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  alignItems: "center",
  flexWrap: "wrap",
};
const list: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: 2,
};
const current: CSSProperties = {
  outline: "1px solid var(--pg-accent, #2f6fed)",
  borderRadius: 4,
};
const dot: CSSProperties = {
  width: 8,
  height: 8,
  borderRadius: 4,
  flex: "0 0 auto",
};
const note: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-muted-fg)",
};
