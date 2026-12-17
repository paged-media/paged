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

// SDK Phase 5 / panel-gallery pass — Articles panel.
//
// Every `<Article>` in reading order, as a tree (Direct Layout 11.30):
// the article (order number, name, member count) with its members under
// it, the page items it reads in that order. A member is named as the
// document's object tree names it; choosing one selects that item on the
// canvas, as a click there would. The tree is panel-kit's VirtualTree:
// windowed, so a long publication costs a screenful of rows, the
// parentage in each row's name, the keyboard of the APG tree, and the
// active row back on the article when it is collapsed under it.
// Reorder/visibility stay honest seams until their Operations land; the
// footer states the panel's role as the accessible-PDF reading-order
// source.

import { useEffect, useState } from "react";

import {
  useCanvasClient,
  useCollection,
  useSelection,
} from "@paged-media/shell";
import type {
  ArticleSummary,
  ElementId,
  SceneTreeNode,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { VirtualTree, type TreeNode } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.articlesPanel", {
  loading: "Loading articles…",
  empty: "No articles in this document.",
  members: "{order} · {count, plural, one {# member} other {# members}}",
  readingOrder: "Order drives accessible-PDF reading order.",
  tree: "Articles",
});

/** A row of the tree: an article, or one of its members. */
interface ArticleNode extends TreeNode {
  /** The article's position and member count (an article row). */
  secondary?: string;
  /** The page item a member row stands for. */
  element?: ElementId;
}

/** Each page item's id and name, by its self id: the document's object
 *  tree, read again when the document changes. */
function useItemNames(): ReadonlyMap<string, { id: ElementId; label: string }> {
  const client = useCanvasClient();
  const [names, setNames] = useState<
    ReadonlyMap<string, { id: ElementId; label: string }>
  >(() => new Map());
  useEffect(() => {
    let live = true;
    const read = () => {
      void client
        .sceneTree()
        .then((roots) => {
          if (!live) return;
          const out = new Map<string, { id: ElementId; label: string }>();
          const walk = (nodes: readonly SceneTreeNode[]) => {
            for (const n of nodes) {
              if (n.id && typeof n.id.id === "string")
                out.set(n.id.id, { id: n.id, label: n.label });
              if (n.children) walk(n.children);
            }
          };
          walk(roots);
          setNames(out);
        })
        .catch(() => {});
    };
    read();
    const off = onDocumentChange(client, read);
    return () => {
      live = false;
      off();
    };
  }, [client]);
  return names;
}

export function ArticlesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { setElementSelection, setElementGeometry } = useSelection();
  const items = useCollection<ArticleSummary>("articles");
  const names = useItemNames();
  const [selected, setSelected] = useState<string | null>(null);
  if (items === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-articles-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }
  const nodes: ArticleNode[] = items.flatMap((a, i) => [
    {
      id: a.selfId,
      parentId: null,
      label: a.name,
      secondary: strings.t(M.members, {
        order: i + 1,
        count: a.members.length,
      }),
    },
    ...a.members.map((m) => ({
      id: `${a.selfId}\u0000${m}`,
      parentId: a.selfId,
      label: names.get(m)?.label ?? m,
      element: names.get(m)?.id,
    })),
  ]);
  const choose = (id: string, node: ArticleNode | null) => {
    setSelected(id);
    const element = node?.element;
    if (!element) return;
    void client
      .setElementSelection([element], "replace")
      .then(async (ids) => {
        setElementSelection(ids);
        setElementGeometry(await client.elementGeometry(ids));
      })
      .catch(() => {});
  };
  return (
    <div data-articles-panel="ready">
      {items.length === 0 ? (
        <div className="p-3 text-xs text-muted-foreground" data-empty-articles>
          {strings.t(M.empty)}
        </div>
      ) : (
        <div data-article-list className="px-1 py-1">
          <VirtualTree<ArticleNode>
            label={strings.t(M.tree)}
            nodes={nodes}
            selectedId={selected}
            onSelect={choose}
            attr="data-article-tree"
            renderRow={(row) =>
              row.node?.secondary !== undefined ? (
                <>
                  <span data-article-name="">{row.label}</span>{" "}
                  <span
                    className="text-muted-foreground"
                    data-article-members=""
                  >
                    {row.node.secondary}
                  </span>
                </>
              ) : (
                row.label
              )
            }
          />
        </div>
      )}
      <div className="px-3 pb-3 text-[10.5px] italic text-muted-foreground">
        {strings.t(M.readingOrder)}
      </div>
    </div>
  );
}
