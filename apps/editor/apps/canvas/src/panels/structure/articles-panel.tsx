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

// Reading order (Direct Layout 20.01; the Articles panel, `paged.articles`).
//
// Every `<Article>` in reading order, as a tree (Direct Layout 11.30):
// the article (order number, name, member count) with its members under
// it in the order they are read, each with the page it is on, and the page
// items on the same pages that the article leaves out ("Outside the
// article"). A member is named as the document's object tree names it;
// choosing one selects that item on the canvas, as a click there would.
// The tree is panel-kit's VirtualTree: windowed, so a long publication
// costs a screenful of rows, the parentage in each row's name, the
// keyboard of the APG tree, and the active row back on the article when it
// is collapsed under it.
//
// Reordering, adding and removing members are shown where they would be,
// switched off with the reason: the engine has no operation that changes
// an article yet. The spread shows no reading-order numbers, so the panel
// offers none. The footer states the panel's role as the accessible-PDF
// reading-order source.

import { useEffect, useState } from "react";

import {
  useCanvasClient,
  useCollectionRead,
  useSelection,
} from "@paged-media/shell";
import type {
  ArticleSummary,
  ElementId,
  PageSummary,
  SceneTreeNode,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { VirtualTree, type TreeNode } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  button,
  folioOf,
  heading,
  line,
  ReadStates,
  Reason,
  section,
} from "./references/shared";

const M = defineMessages("app.articlesPanel", {
  loading: "Loading articles…",
  failed: "The articles could not be read.",
  empty: "No articles in this document.",
  members: "{order} · {count, plural, one {# member} other {# members}}",
  readingOrder: "Order drives accessible-PDF reading order.",
  tree: "Articles",
  title: "Reading order",
  onPage: "page {folio}",
  outside: "Outside the article",
  moveUp: "Move up",
  moveDown: "Move down",
  addSelection: "Add selection",
  remove: "Remove",
  gated:
    "Changing an article's members or their order needs an engine operation this version does not have.",
});

/** A row of the tree: an article, one of its members, or what it leaves
 *  out on its pages. */
interface ArticleNode extends TreeNode {
  /** The article's position and member count (an article row). */
  secondary?: string;
  /** The page a member (or an item outside) is on, by its folio. */
  page?: string;
  /** The page item a member row stands for. */
  element?: ElementId;
  /** The article a member or an outside row belongs to. */
  article?: string;
}

interface Item {
  id: ElementId;
  label: string;
  /** Its page's position in the document; -1 off the pages. */
  pageIndex: number;
}

interface ObjectTree {
  /** Each page item by its self id. */
  items: ReadonlyMap<string, Item>;
  /** The page items directly on each page, by the page's position. */
  onPage: ReadonlyArray<readonly string[]>;
}

const NO_TREE: ObjectTree = { items: new Map(), onPage: [] };

/** Each page item's id, name and page, by its self id: the document's
 *  object tree, read again when the document changes. */
function useObjectTree(): ObjectTree {
  const client = useCanvasClient();
  const [tree, setTree] = useState<ObjectTree>(NO_TREE);
  useEffect(() => {
    let live = true;
    const read = () => {
      void client
        .sceneTree()
        .then((roots) => {
          if (!live) return;
          const items = new Map<string, Item>();
          const onPage: string[][] = [];
          let pageIndex = -1;
          const walk = (nodes: readonly SceneTreeNode[], top: boolean) => {
            for (const n of nodes) {
              if (n.kind === "Page") {
                pageIndex = onPage.length;
                onPage.push([]);
                walk(n.children ?? [], true);
                pageIndex = -1;
                continue;
              }
              if (n.id && typeof n.id.id === "string") {
                items.set(n.id.id, { id: n.id, label: n.label, pageIndex });
                if (top && pageIndex >= 0) onPage[pageIndex]!.push(n.id.id);
              }
              if (n.children) walk(n.children, false);
            }
          };
          walk(roots, false);
          setTree({ items, onPage });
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
  return tree;
}

/** The tree's rows: each article, its members in reading order, and the
 *  items on its pages it leaves out. */
function articleNodes(
  articles: readonly ArticleSummary[],
  tree: ObjectTree,
  folios: readonly string[],
  membersText: (order: number, count: number) => string,
  outsideText: string,
): ArticleNode[] {
  const folio = (i: number) => (i >= 0 ? folios[i] : undefined);
  return articles.flatMap((a, i) => {
    const members = new Set(a.members);
    const pages = new Set(
      a.members
        .map((m) => tree.items.get(m)?.pageIndex ?? -1)
        .filter((p) => p >= 0),
    );
    const outside = [...pages]
      .sort((x, y) => x - y)
      .flatMap((p) => (tree.onPage[p] ?? []).filter((id) => !members.has(id)));
    const outsideId = `${a.selfId}\u0000outside`;
    return [
      {
        id: a.selfId,
        parentId: null,
        label: a.name,
        secondary: membersText(i + 1, a.members.length),
      },
      ...a.members.map((m) => {
        const item = tree.items.get(m);
        return {
          id: `${a.selfId}\u0000${m}`,
          parentId: a.selfId,
          label: item?.label ?? m,
          element: item?.id,
          page: item ? folio(item.pageIndex) : undefined,
          article: a.selfId,
        };
      }),
      ...(outside.length === 0
        ? []
        : [
            {
              id: outsideId,
              parentId: a.selfId,
              label: outsideText,
              article: a.selfId,
            },
            ...outside.map((o) => {
              const item = tree.items.get(o)!;
              return {
                id: `${outsideId}\u0000${o}`,
                parentId: outsideId,
                label: item.label,
                element: item.id,
                page: folio(item.pageIndex),
                article: a.selfId,
              };
            }),
          ]),
    ];
  });
}

/** What would change the chosen article, switched off with the reason. */
function GatedEdits() {
  const strings = useStrings();
  return (
    <div className={section} style={line} data-article-edits>
      <div className="flex flex-wrap gap-2">
        {[M.moveUp, M.moveDown, M.addSelection, M.remove].map((label) => (
          <button
            key={label}
            type="button"
            className={button}
            style={line}
            disabled
            data-article-edit={label}
          >
            {strings.t(label)}
          </button>
        ))}
      </div>
      <Reason attr="data-article-edits-gated">{strings.t(M.gated)}</Reason>
    </div>
  );
}

export function ArticlesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { setElementSelection, setElementGeometry } = useSelection();
  const read = useCollectionRead<ArticleSummary>("articles");
  const pagesRead = useCollectionRead<PageSummary>("pages");
  const tree = useObjectTree();
  const [selected, setSelected] = useState<string | null>(null);
  const folios = (pagesRead.items ?? []).map(folioOf);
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
    <ReadStates
      read={read}
      panel="data-articles-panel"
      loading={strings.t(M.loading)}
      failed={strings.t(M.failed)}
    >
      {(items) => {
        const nodes = articleNodes(
          items,
          tree,
          folios,
          (order, count) => strings.t(M.members, { order, count }),
          strings.t(M.outside),
        );
        return (
          <div data-articles-panel="ready">
            <div className={`${heading} px-3 pt-2`}>{strings.t(M.title)}</div>
            {items.length === 0 ? (
              <div
                className="p-3 text-xs text-muted-foreground"
                data-empty-articles
              >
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
                    ) : row.node?.page !== undefined ? (
                      <>
                        {row.label}{" "}
                        <span
                          className="text-muted-foreground"
                          data-member-page=""
                        >
                          · {strings.t(M.onPage, { folio: row.node.page })}
                        </span>
                      </>
                    ) : (
                      row.label
                    )
                  }
                />
              </div>
            )}
            {selected !== null && items.length > 0 && <GatedEdits />}
            <div className="px-3 pb-3 text-[10.5px] italic text-muted-foreground">
              {strings.t(M.readingOrder)}
            </div>
          </div>
        );
      }}
    </ReadStates>
  );
}
