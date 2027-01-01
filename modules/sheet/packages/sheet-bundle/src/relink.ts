// A document's workbooks, one after the other (sheet ADR 543): the number of
// the one that takes another's place, what the pages still show of the one
// before, and the relink that lets it show the one there is.

import type { BundleHost } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import type { SheetEngine } from "./engine";
import {
  pagePlacements,
  type PagePlacement,
  type Relinked,
  type Stamped,
  type Takes,
} from "./former";
import { COMMANDS, NOTICES } from "./messages";
import { stampedItems } from "./page-reads";
import type { SessionState } from "./session-state";
import { readWorkbookPart } from "./workbook-part";

/** How long changes of the document settle before the pages are read. */
const RECOUNT_DEBOUNCE_MS = 300;

interface Session {
  host: BundleHost;
  state: SessionState;
  /** A workbook of its own, which no document shows. */
  detached: boolean;
  /** `state` changed. */
  changed(): void;
  /** Work in the document (`holdDocument`). */
  work<T>(p: Promise<T>): Promise<T>;
  /** Bind the placements `takes` names to the workbook and show it there. */
  show(takes: Takes): Promise<void>;
}

export type Relinks = ReturnType<typeof relinks>;

export function relinks({
  host,
  state,
  detached,
  changed,
  work,
  show,
}: Session) {
  let unwritten: number | null | undefined;
  /** What the pages showed when a workbook took the document's place. */
  let replaced: Stamped | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const settle = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  let relinked = false;

  /** The number of the workbook that takes the place of the document's:
   *  what the pages show of that one stays its own. */
  async function next(engine: SheetEngine): Promise<number | undefined> {
    if (detached || !engine.setWorkbook) return undefined;
    const held: (number | null)[] = [];
    let items: Stamped = [];
    try {
      if (state.engine && state.fileName !== null)
        held.push(state.engine.workbook?.() ?? null);
      else {
        const part = await readWorkbookPart(host);
        if (part) held.push(part.number);
      }
      items = await stampedItems(host);
    } catch (err) {
      host.log.debug("workbook number: the document could not be read", err);
    }
    replaced = items;
    const values = items.map((i) => i.value);
    return engine.page("nextWorkbook", { held, values }) ?? undefined;
  }

  function take(engine: SheetEngine, number: number | undefined): void {
    if (number === undefined) return;
    engine.setWorkbook?.(number);
    unwritten = number;
  }

  /** Count what the pages show of a workbook the document had before, and
   *  this one has too: the panel offers to relink it. */
  async function count(items?: Stamped): Promise<number> {
    const engine = state.engine;
    let placed: PagePlacement[] = [];
    try {
      if (engine?.former && !detached)
        placed = await pagePlacements(host, engine, items);
    } catch (err) {
      host.log.debug("earlier placements could not be counted", err);
    }
    const there = placed.filter((p) => p.former?.there).map((p) => p.item);
    const now = new Set(there).size;
    if (engine === state.engine && now !== state.former) {
      state.former = now;
      changed();
    }
    return now;
  }

  return {
    next,
    take,
    /** `engine` takes the place of the document's workbook. */
    replaces: async (engine: SheetEngine): Promise<void> =>
      take(engine, await next(engine)),
    /** No workbook took the document's place after all. */
    stays(): void {
      replaced = null;
    },

    /** A relink may be undone or redone: the history then says which
     *  placements are the workbook's. */
    relinked: () => relinked,
    /** Nothing placed is tracked any more. */
    restart(): void {
      relinked = false;
    },
    /** The document is left. */
    forget(): void {
      settle();
      unwritten = undefined;
      replaced = null;
    },

    /** The number of the workbook (null: the document's first) while its part
     *  does not name it yet. */
    unwritten: () => unwritten,
    /** The part names `number`. */
    written(number: number | null | undefined): void {
      if (unwritten === number) unwritten = undefined;
    },
    /** The workbook is `number` now; undefined: what its part says. */
    renumbered(number: number | null | undefined): void {
      unwritten = number;
    },

    count,
    /** What someone else changed may have taken such a placement away. */
    recount(): void {
      settle();
      if (state.former === 0) return;
      timer = setTimeout(() => {
        timer = null;
        void work(count());
      }, RECOUNT_DEBOUNCE_MS);
    },

    /** After a workbook took another's place: say what the pages still show
     *  of the one before. */
    async tell(): Promise<void> {
      const items = replaced;
      replaced = null;
      if (!items || (await count(items)) === 0) return;
      host.notify?.({
        action: t(NOTICES.openWorkbook),
        outcome: "success",
        prominent: true,
        title: t(NOTICES.former, { count: state.former }),
        remedy: {
          label: t(COMMANDS.relink),
          command: "media.paged.sheet.command.relink",
        },
        key: "sheet.former-workbook",
      });
    },

    /** Let what the pages show of a workbook the document had before show
     *  this one: the same cells of the sheet with the same name, the chart
     *  with the same number on it. All of it, or `items`. One undo step. */
    async relink(items?: readonly string[]): Promise<Relinked> {
      const engine = state.engine;
      if (!engine) throw new Error("no workbook is open");
      const before = await pagePlacements(host, engine);
      const is = (p: PagePlacement, item: string) =>
        p.item === item || p.own === item;
      for (const item of items ?? [])
        if (!before.some((p) => is(p, item)))
          throw new Error(`invalidValue: ${item} shows nothing of a workbook`);
      const asked = before.filter(
        (p) => p.former && (!items || items.some((item) => is(p, item))),
      );
      const found = new Set(
        asked.flatMap((p) => (p.former?.there ? p.id : [])),
      );
      if (found.size > 0) {
        relinked = true;
        await show((_, id) => found.has(id));
      }
      const shown = (all: PagePlacement[]) =>
        new Set(all.flatMap((p) => (p.former ? [] : p.item)));
      const was = shown(before);
      const now = shown(await pagePlacements(host, engine));
      await count();
      const left = new Map(
        asked.flatMap(({ item, former }) => {
          if (!former || former.there) return [];
          const { sheet, chart } = former;
          const of = { item, sheet, ...(chart === undefined ? {} : { chart }) };
          return [[item, of] as const];
        }),
      );
      const byItem = (a: string, b: string) => (a < b ? -1 : 1);
      return {
        relinked: [...now].filter((item) => !was.has(item)).sort(byItem),
        left: [...left.values()].sort((a, b) => byItem(a.item, b.item)),
      };
    },
  };
}
