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
// The article is edited here (engine ADR 1394), with buttons under the
// tree that the keyboard reaches: a chosen member moves up or down in the
// reading order or leaves the article; the last member chosen is where an item
// goes in, and an insertion line under it says so; an item outside the
// article is added after it ("Add after Main story"); an article is
// renamed, deleted, or made from the items selected on the canvas. Each
// is ONE undo step, and none moves artwork or changes the stacking order:
// only the reading sequence changes.
//
// The spread shows no reading-order numbers, so the panel offers none. The
// footer states the panel's role: the order an accessible PDF is read in
// (the tagged PDF follows the stories' order today; ADR 1394 left the
// export alone).

import { useEffect, useState } from "react";

import {
  useCanvasClient,
  useCollectionRead,
  useSelection,
} from "@paged-media/shell";
import type {
  ArticleSummary,
  ElementId,
  Mutation,
  PageSummary,
  SceneTreeNode,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import {
  refusalText,
  VirtualTree,
  type TreeNode,
  type TreeRow,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  button,
  field,
  folioOf,
  heading,
  line,
  Outcome,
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
  remove: "Remove from article",
  addAfter: "Add after {name}",
  addAtEnd: "Add to the end",
  insertionPoint: "Items go in after this one",
  newArticle: "New article",
  newArticleName: "Article name",
  newFromSelection:
    "Makes an article of the items selected on the canvas, in the order they were selected.",
  selectFirst: "Select page items on the canvas to add them.",
  rename: "Rename",
  deleteArticle: "Delete article",
  deleteNote: "Its members stay on their pages.",
  articleName: "Name of {name}",
  first: "It is read first.",
  last: "It is read last.",
  order:
    "Moving a row changes only the reading order: nothing moves on the page and the stacking order stays.",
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
  /** A member row's place in its article's reading order. */
  index?: number;
  /** The page item's self id (a member or an outside row). */
  item?: string;
  /** A row of an item outside the article. */
  outside?: boolean;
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

/** The tree's row id of an article's member. */
export const memberRow = (article: string, item: string) =>
  `${article}\u0000${item}`;
/** The tree's row id of an item an article leaves out. */
export const outsideRow = (article: string, item: string) =>
  `${article}\u0000outside\u0000${item}`;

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
      ...a.members.map((m, index) => {
        const item = tree.items.get(m);
        return {
          id: memberRow(a.selfId, m),
          parentId: a.selfId,
          label: item?.label ?? m,
          element: item?.id,
          page: item ? folio(item.pageIndex) : undefined,
          article: a.selfId,
          index,
          item: m,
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
                id: outsideRow(a.selfId, o),
                parentId: outsideId,
                label: item.label,
                element: item.id,
                page: folio(item.pageIndex),
                article: a.selfId,
                item: o,
                outside: true,
              };
            }),
          ]),
    ];
  });
}

type Said = { ok: boolean; text: string } | null;

/** The edits of the chosen row: an article's, a member's, or an item's
 *  outside the article. */
function ArticleEdits({
  node,
  article,
  after,
  canvasItems,
  run,
}: {
  node: ArticleNode;
  article: ArticleSummary;
  /** The member items go in after (the insertion line), when one is. */
  after: ArticleNode | null;
  /** The page items selected on the canvas, by self id. */
  canvasItems: readonly string[];
  run: (op: Mutation) => Promise<boolean>;
}) {
  const strings = useStrings();
  const [name, setName] = useState<string | null>(null);
  const shownName = name ?? article.name;
  const btn = (
    label: string,
    attr: string,
    onClick: (() => void) | null,
    reason?: string,
  ) => (
    <button
      key={attr}
      type="button"
      className={button}
      style={line}
      disabled={onClick === null}
      title={onClick === null ? reason : undefined}
      onClick={onClick ?? undefined}
      data-article-edit={attr}
    >
      {label}
    </button>
  );
  const op = (o: string, args: object) => ({ op: o, args }) as Mutation;
  if (node.index !== undefined && node.item) {
    // A member: up, down, out.
    const i = node.index;
    const n = article.members.length;
    return (
      <div className={section} style={line} data-article-edits="member">
        <div className="flex flex-wrap gap-2">
          {btn(
            strings.t(M.moveUp),
            "move-up",
            i > 0
              ? () =>
                  void run(
                    op("moveArticleMember", {
                      articleId: article.selfId,
                      item: node.item,
                      index: i - 1,
                    }),
                  )
              : null,
            strings.t(M.first),
          )}
          {btn(
            strings.t(M.moveDown),
            "move-down",
            i < n - 1
              ? () =>
                  void run(
                    op("moveArticleMember", {
                      articleId: article.selfId,
                      item: node.item,
                      index: i + 1,
                    }),
                  )
              : null,
            strings.t(M.last),
          )}
          {btn(strings.t(M.remove), "remove", () => {
            void run(
              op("removeArticleMember", {
                articleId: article.selfId,
                item: node.item,
              }),
            );
          })}
        </div>
        <Reason attr="data-article-order-note">{strings.t(M.order)}</Reason>
      </div>
    );
  }
  if (node.outside && node.item) {
    // An item the article leaves out: in after the insertion point.
    const index = after?.index !== undefined ? after.index + 1 : undefined;
    return (
      <div className={section} style={line} data-article-edits="outside">
        {btn(
          after
            ? strings.t(M.addAfter, { name: after.label })
            : strings.t(M.addAtEnd),
          "add",
          () =>
            void run(
              op("addArticleMember", {
                articleId: article.selfId,
                item: node.item,
                ...(index !== undefined ? { index } : {}),
              }),
            ),
        )}
      </div>
    );
  }
  if (node.id !== article.selfId) return null;
  // The article: its name, the canvas selection in, delete.
  const fresh = canvasItems.filter((id) => !article.members.includes(id));
  return (
    <div className={section} style={line} data-article-edits="article">
      <div className="flex gap-2">
        <input
          className={field}
          style={line}
          aria-label={strings.t(M.articleName, { name: article.name })}
          value={shownName}
          onChange={(e) => setName(e.target.value)}
          data-article-name-field
        />
        {btn(
          strings.t(M.rename),
          "rename",
          shownName.trim() && shownName.trim() !== article.name
            ? () => {
                void run(
                  op("renameArticle", {
                    articleId: article.selfId,
                    name: shownName.trim(),
                  }),
                ).then((ok) => {
                  if (ok) setName(null);
                });
              }
            : null,
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {btn(
          strings.t(M.addSelection),
          "add-selection",
          fresh.length > 0
            ? () => {
                const at = after?.index !== undefined ? after.index + 1 : null;
                const ops = fresh.map((item, k) =>
                  op("addArticleMember", {
                    articleId: article.selfId,
                    item,
                    ...(at !== null ? { index: at + k } : {}),
                  }),
                );
                void run(
                  ops.length === 1
                    ? ops[0]!
                    : ({ op: "batch", args: { ops } } as unknown as Mutation),
                );
              }
            : null,
          strings.t(M.selectFirst),
        )}
        {btn(strings.t(M.deleteArticle), "delete", () => {
          void run(op("deleteArticle", { articleId: article.selfId }));
        })}
      </div>
      {fresh.length === 0 && <Reason>{strings.t(M.selectFirst)}</Reason>}
      <Reason>{strings.t(M.deleteNote)}</Reason>
    </div>
  );
}

/** New article: named, made of the items selected on the canvas. */
function NewArticle({
  canvasItems,
  run,
}: {
  canvasItems: readonly string[];
  run: (op: Mutation) => Promise<boolean>;
}) {
  const strings = useStrings();
  const [name, setName] = useState("");
  return (
    <div className={section} style={line} data-new-article>
      <div className={heading}>{strings.t(M.newArticle)}</div>
      <div className="flex gap-2">
        <input
          className={field}
          style={line}
          aria-label={strings.t(M.newArticleName)}
          placeholder={strings.t(M.newArticleName)}
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-new-article-name
        />
        <button
          type="button"
          className={button}
          style={line}
          disabled={!name.trim()}
          onClick={() => {
            void run({
              op: "createArticle",
              args: { name: name.trim(), members: [...canvasItems] },
            } as Mutation).then((ok) => {
              if (ok) setName("");
            });
          }}
          data-new-article-create
        >
          {strings.t(M.newArticle)}
        </button>
      </div>
      <Reason>{strings.t(M.newFromSelection)}</Reason>
    </div>
  );
}

export function ArticlesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { elementSelection, setElementSelection, setElementGeometry } =
    useSelection();
  const read = useCollectionRead<ArticleSummary>("articles");
  const pagesRead = useCollectionRead<PageSummary>("pages");
  const tree = useObjectTree();
  const [selected, setSelected] = useState<string | null>(null);
  // Per article, the member items go in after: the last member chosen.
  const [insertAfter, setInsertAfter] = useState<
    Readonly<Record<string, string>>
  >({});
  const [outcome, setOutcome] = useState<Said>(null);
  const folios = (pagesRead.items ?? []).map(folioOf);
  const canvasItems = elementSelection
    .map((id) => id.id)
    .filter((id): id is string => typeof id === "string" && tree.items.has(id));
  const run = async (op: Mutation): Promise<boolean> => {
    const reply = await client.mutate(op);
    if (reply.kind === "mutationFailed") {
      setOutcome({
        ok: false,
        text: refusalText(reply.payload.error, "Article"),
      });
      return false;
    }
    setOutcome(null);
    return true;
  };
  const choose = (id: string, node: ArticleNode | null) => {
    setSelected(id);
    if (node?.article && node.index !== undefined && node.item) {
      const article = node.article;
      const item = node.item;
      setInsertAfter((prev) => ({ ...prev, [article]: item }));
    }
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
        const node = nodes.find((n) => n.id === selected) ?? null;
        const articleOf = (id: string | undefined) =>
          items.find((a) => a.selfId === id) ?? null;
        const article = node ? articleOf(node.article ?? node.id) : null;
        // The insertion point of the chosen row's article, while it is
        // still one of its members.
        const afterItem = article ? insertAfter[article.selfId] : undefined;
        const after =
          article && afterItem && article.members.includes(afterItem)
            ? (nodes.find(
                (n) => n.id === memberRow(article.selfId, afterItem),
              ) ?? null)
            : null;
        const isInsertionPoint = (row: TreeRow<ArticleNode>) => {
          const n = row.node;
          if (!n?.article || n.index === undefined || !n.item) return false;
          return insertAfter[n.article] === n.item;
        };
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
                  rowAttrs={(row) => ({
                    "data-insertion-point": isInsertionPoint(row)
                      ? ""
                      : undefined,
                  })}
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
                      <span
                        className="block"
                        style={
                          isInsertionPoint(row)
                            ? {
                                boxShadow:
                                  "inset 0 -2px 0 0 var(--pg-focus, currentColor)",
                              }
                            : undefined
                        }
                        title={
                          isInsertionPoint(row)
                            ? strings.t(M.insertionPoint)
                            : undefined
                        }
                      >
                        {row.label}{" "}
                        <span
                          className="text-muted-foreground"
                          data-member-page=""
                        >
                          · {strings.t(M.onPage, { folio: row.node.page })}
                        </span>
                      </span>
                    ) : (
                      row.label
                    )
                  }
                />
              </div>
            )}
            {node && article && (
              <ArticleEdits
                key={node.id}
                node={node}
                article={article}
                after={after}
                canvasItems={canvasItems}
                run={run}
              />
            )}
            <Outcome text={outcome?.text ?? null} ok={outcome?.ok ?? true} />
            <NewArticle canvasItems={canvasItems} run={run} />
            <div className="px-3 pb-3 text-[10.5px] italic text-muted-foreground">
              {strings.t(M.readingOrder)}
            </div>
          </div>
        );
      }}
    </ReadStates>
  );
}
