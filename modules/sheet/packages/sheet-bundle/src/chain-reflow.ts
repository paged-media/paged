// A paginated chain kept live (Wave 2D, S-05; §8.5): re-paginated when one
// of its frames is resized, and on demand after a workbook edit. Each pass
// is `paginatePass`; this is the subscription that schedules them, one that
// a resize provokes in the resize's undo step (sheet ADR 534 amendment).

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

import {
  contentHash,
  parseBinding,
  type LoweredContent,
} from "../../sheet-host-model/src";
import type { SheetEngine } from "./engine";
import {
  paginatePass,
  recordedTables,
  type ChainLowerResult,
  type ChainOptions,
  type ChainTable,
} from "./chain-lower";
import { resolveChain, type ChainFrame } from "./page-reads";
import type { NamedStep, RefreshSteps } from "./refresh-step";

/** How many contents a chain keeps for the history to come back to. */
const KEPT_CONTENTS = 64;

/** How long a burst of reflow events settles before ONE re-pagination. */
export const CHAIN_REFLOW_DEBOUNCE_MS = 150;

/** A live chain placement (Wave 4): re-paginates on reflow (debounced) and
 *  on demand (`refresh()`, after workbook edits), always REPLACING the
 *  placement's own tables rather than adding new ones. */
export interface ChainSubscription extends Disposable {
  /** Re-paginate now (serialised behind any pass in flight), writing through
   *  `via` (a refresh's step, sheet ADR 534). With the sheet's name, when it
   *  was renamed: the record is re-stamped with it. */
  refresh(
    sheetName?: string,
    via?: BundleHost,
  ): Promise<ChainLowerResult | null>;
  /** The latest pass (null before the first). */
  current(): ChainLowerResult | null;
  /** Resolves when the pass in flight (if any) has finished. */
  idle(): Promise<ChainLowerResult | null>;
}

/**
 * Subscribe to live re-pagination for a chain (Wave 2D, S-05; §8.5). Every
 * `host.document.onDidChange` event that carries `reflow` for a frame IN the
 * chain schedules a re-pagination, DEBOUNCED (`debounceMs`) so a resize drag
 * paginates once at its end, whatever committed the change: a `resizeFrame`
 * (`mutationApplied`) or a frame resized by its handles (`gestureCommitted`,
 * which carries the reflow from core v0.71.13 through plugin-sdk 0.2.58).
 * The event is keyed off the field's presence: an older host reports a
 * handle resize without it, and the split stays where it was, as before.
 * Events with NO `reflow` are the §8.5 transform case (move/scale/rotate is
 * display-only) and are IGNORED. Each pass refreshes the tables of the
 * previous one in place (pass `from` — the `lowerPaginatedToChain` result —
 * so the first reflow replaces what that placed instead of adding to it).
 * With `steps` (sheet ADR 534 amendment) the pass joins the undo step of the
 * resize that provoked it, and is not run when an undo or a redo came in
 * between: the history put the split where it belongs.
 */
export function subscribeChainReflow(
  host: BundleHost,
  engine: SheetEngine,
  sheet: number,
  range: string | readonly string[],
  chainStoryId: string,
  opts?: ChainOptions & {
    from?: ChainLowerResult | null;
    debounceMs?: number;
    steps?: RefreshSteps;
    /** Every pass is work in the document (`holdDocument`). */
    work?: <T>(pass: Promise<T>) => Promise<T>;
  },
): ChainSubscription {
  let last: ChainLowerResult | null = opts?.from ?? null;
  // The chain's record names the sheet: read once, and again by a refresh
  // that is handed the name (a renamed sheet re-stamps the record, so the
  // chain is still found on reopen).
  let sheetName = opts?.sheetName;
  try {
    sheetName ??= engine.listSheets().find((x) => x.id === sheet)?.name;
  } catch {
    // Read again by the pass that needs it.
  }
  const passOpts = () => (sheetName ? { ...opts, sheetName } : opts);
  let chainFrameIds = new Set<string>(last?.chain.map((c) => c.frameId) ?? []);
  if (chainFrameIds.size === 0) {
    void resolveChain(host, chainStoryId).then((chain) => {
      if (chainFrameIds.size === 0)
        chainFrameIds = new Set(chain.map((c) => c.frameId));
    });
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<ChainLowerResult | null> = Promise.resolve(last);
  let disposed = false;
  /** Whether a pass is writing: its own change events are not the
   *  document's. */
  let passing = false;
  /** The document changed since the last pass, and whether its history moved:
   *  the tables then show what the record on the first frame says. */
  let foreign = false;
  let behind = false;
  /** What the tables showed, by hash, for the history to come back to. */
  const contents = new Map<string, LoweredContent>();
  const keep = (tables: readonly ChainTable[]) => {
    for (const { shown } of tables)
      if (shown) contents.set(contentHash(shown.content), shown.content);
    for (const hash of contents.keys())
      if (contents.size > KEPT_CONTENTS) contents.delete(hash);
  };
  if (last) keep(last.tables);

  /** The tables the record on the chain's first frame names. */
  const reread = async (chain: ChainFrame[]): Promise<void> => {
    const head = { kind: "textFrame", id: chain[0]!.frameId } as const;
    const data = parseBinding(await host.document.getMetadata(head))?.data;
    if (!last || !data?.chain) return;
    const find = (hash: string) => contents.get(hash);
    const { chain: record, sheet: name } = data;
    last = {
      ...last,
      recordKey: undefined,
      ...recordedTables(engine, chainStoryId, chain, range, record, name, find),
    };
  };

  const run = (
    renamed?: string,
    via = host,
  ): Promise<ChainLowerResult | null> => {
    if (renamed) sheetName = renamed;
    inflight = inflight.then(async () => {
      if (disposed) return last;
      const chain = await resolveChain(host, chainStoryId);
      // The workbook may have been replaced meanwhile.
      if (disposed || chain.length === 0) return last;
      if (behind) await reread(chain);
      const from = last && foreign ? { ...last, unverified: true } : last;
      [behind, foreign, passing] = [false, false, true];
      const next = await paginatePass(
        via,
        engine,
        sheet,
        range,
        chainStoryId,
        chain,
        from,
        passOpts(),
      ).finally(() => (passing = false));
      // Refused: what the last pass left still stands.
      last = next ?? from;
      if (next) keep(next.tables);
      chainFrameIds = new Set(chain.map((c) => c.frameId));
      return last;
    });
    void opts?.work?.(inflight);
    return inflight;
  };

  const steps = opts?.steps;
  /** The step of the last resize the pending pass follows. */
  let resized: NamedStep | undefined;
  const sub = host.document.onDidChange((e) => {
    const history = e.kind === "undoApplied" || e.kind === "redoApplied";
    behind ||= history;
    // A change that reports a reflow resized one frame and nothing else.
    const own = passing && e.kind === "mutationApplied";
    foreign ||= history || !(own || e.reflow);
    // §8.5: no reflow → a pure transform → DO NOT re-paginate. A resize
    // reports one on a mutation and, from core v0.71.13, on a gesture.
    if (!e.reflow) return;
    if (chainFrameIds.size > 0 && !chainFrameIds.has(e.reflow.frameId)) return;
    resized =
      steps?.joins && typeof e.appliedSeq === "number"
        ? steps.name(e.appliedSeq)
        : undefined;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const join = resized;
      resized = undefined;
      if (!join || !steps) return void run();
      if (steps.moved(join)) return;
      void run(undefined, steps.begin(join).host);
    }, opts?.debounceMs ?? CHAIN_REFLOW_DEBOUNCE_MS);
  });

  return {
    refresh: (name?: string, via?: BundleHost) => run(name, via),
    current: () => last,
    idle: () => inflight,
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      sub.dispose();
    },
  };
}
