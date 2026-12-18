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

// Direct Layout 30.02 — the way back from a workspace step a Data overview
// row opened. It names the row's object; for a binding, the field it reads,
// its query and the frame it is placed in (with its page), and Show frame
// takes the user there (the inspector above Bind fields then shows the
// mapping). Back to overview selects the row again and opens the overview
// with the focus on it (`openPanel(id, { focus })`, extensions ADR 348
// amendment 4); the dock kept the overview's search and scroll.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { OBJECTS as M } from "../messages";
import { elementOfAddress } from "../property-session";
import type { DataSourceSession } from "../session";
import { BIND, OBJECTS_PANEL_ID, overviewSelection } from "./objects-panel";

/** What the way back says about a binding: what it reads and where it is. */
interface BindingFacts {
  expr: string;
  query: string;
  /** The page item it is placed in, its name and its page's label. */
  frame: { element: ElementId; name: string; page: string } | null;
}

/** The object's id, the last segment of its address. */
const idOf = (address: string) => address.slice(address.lastIndexOf("/") + 1);

/** A page item's name and page label, from one read of the scene tree. */
async function placeOf(
  host: BundleHost,
  item: string,
): Promise<{ name: string; page: string } | null> {
  type Node = Awaited<ReturnType<BundleHost["document"]["tree"]>>[number];
  let found: { name: string; page: string } | null = null;
  const walk = (nodes: readonly Node[], page: string | null): void => {
    for (const n of nodes) {
      if (found) return;
      // The engine's tree names a page "Page".
      const here = n.kind.toLowerCase() === "page" ? n.label : page;
      if (here !== null && n.id && `${n.id.kind}:${String(n.id.id)}` === item) {
        found = { name: n.label, page: here };
        return;
      }
      walk(n.children ?? [], here);
    }
  };
  try {
    walk(await host.document.tree(), null);
  } catch {
    return null;
  }
  return found;
}

/** A binding's definition and placement, read once. */
async function bindingFacts(
  host: BundleHost,
  session: DataSourceSession,
  id: string,
): Promise<BindingFacts | null> {
  const def = await session.bindingDefinition(id);
  if (!def) return null;
  const placed = ((await session.placements?.()) ?? []).find(
    (p) => p.binding === id,
  );
  const element = placed ? elementOfAddress(placed.address) : null;
  const where = placed && element ? await placeOf(host, placed.address) : null;
  return {
    expr: String(def.expr ?? def.path ?? ""),
    query: String(def.query ?? ""),
    frame: element && where ? { element, ...where } : null,
  };
}

export function OverviewReturn({
  host,
  session,
  from,
}: {
  host: BundleHost;
  session: DataSourceSession;
  /** The overview row's object address. */
  from: string;
}): ReactElement {
  const { t } = useStrings();
  const isBinding = overviewSelection(from) === BIND.binding;
  const [facts, setFacts] = useState<{
    from: string;
    facts: BindingFacts | null;
  } | null>(null);
  useEffect(() => {
    if (!isBinding) return;
    let live = true;
    void bindingFacts(host, session, idOf(from)).then((f) => {
      if (live) setFacts({ from, facts: f });
    });
    return () => {
      live = false;
    };
  }, [host, session, from, isBinding]);
  const binding = facts?.from === from ? facts.facts : null;

  async function showFrame(element: ElementId) {
    if (host.supports("viewport.pages@1")) {
      const [g] = await host.document.elementGeometry([element]);
      if (g?.pageId) await host.viewport.goToPage(g.pageId);
    }
    await host.selection.set([element]);
  }

  function back() {
    const select = overviewSelection(from);
    if (select) host.bindings.publish(select, from);
    host.shell.openPanel(OBJECTS_PANEL_ID, { focus: { id: from } });
  }

  return (
    <section style={card} data-data-from-overview={from}>
      <div style={row}>
        <span style={note}>{t(M.fromOverview)}</span>
        <strong data-data-from-overview-name>{idOf(from)}</strong>
      </div>
      {binding && (
        <>
          <span style={note} data-data-from-overview-reads>
            {t(M.readsFrom, { expr: binding.expr, query: binding.query })}
          </span>
          {binding.frame ? (
            <div style={row}>
              <span style={note} data-data-from-overview-frame>
                {t(M.inFrame, {
                  frame: binding.frame.name,
                  page: binding.frame.page,
                })}
              </span>
              <button
                type="button"
                data-data-show-frame
                onClick={() => void showFrame(binding.frame!.element)}
              >
                {t(M.showFrame)}
              </button>
            </div>
          ) : (
            <span style={note}>{t(M.notPlaced)}</span>
          )}
        </>
      )}
      <div style={row}>
        <button type="button" data-data-back-to-overview onClick={back}>
          {t(M.backToOverview)}
        </button>
      </div>
    </section>
  );
}

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
  padding: space[2],
  border: "1px solid var(--pg-border, #d0d5dd)",
  borderRadius: 6,
};
const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  alignItems: "center",
  flexWrap: "wrap",
};
const note: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-muted-fg)",
};
