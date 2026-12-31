// The undo step a refresh of the placed content writes into (sheet ADR 534,
// engine ADR 1004, extensions ADR 337).
//
// A workbook edit reaches the page as a refresh: the placed tables re-poured
// or their bindings re-stamped, the charts replaced, the chains paginated
// again. Those are document mutations, and each was an undo step of its own
// after the edit's (the object model's version label): one undo took back
// the refresh and left the edit, or the edit and left the refresh, as the
// debounce happened to fall. A refresh now writes through a view of the host
// that puts every write into ONE step:
//
//   · into the edit's step when the edit names one (`begin(appliedSeq)`: an
//     object-model write's commit, a typed command's label), so one undo
//     reverts the edit and its page and one redo replays both;
//   · else into the step the refresh's first write makes (a grid edit is
//     the session's journal, not a document step: the refresh is the step),
//     so a refresh of several placements is still one undo.
//
// The engine refuses a join (`notAmendable`, nothing applied) in two races:
//
//   · an undo or a redo ran since the step was named: the history already
//     put the page where it belongs, and the object model's follower loads
//     the workbook version the label names. The refresh writes nothing more,
//     never a new step that would clear the redo stack;
//   · another step came after it (the user did something else meanwhile):
//     the page still has to follow the workbook, so the write lands as a step
//     of its own, as every refresh did before, and the rest of the refresh
//     joins that one.
//
// A refresh another document change provokes (a window frame resized, a
// frame linked after it, a document style the mapping names appearing;
// `document-changes.ts`) joins the step that change committed the same way.
// The change NAMES its step when it is seen (`name`) and the refresh begins
// from that name a debounce later: an undo or a redo in between counts from
// the naming, not from the refresh's begin.
//
// A step handed over by its number (a write's commit) counts the same way,
// from the moment its commit was seen (its change event, which arrives with
// the commit's reply), not from the refresh's begin: an undo that lands
// between the commit and the refresh (the registry names the step in a
// round trip of its own) took the step back, and a refusal after it is the
// history's, never "another step came first" (amendment 2).
//
// On a host without `document.mutate.amend@1` the view is the host itself.

import { isNotAmendable } from "@paged-media/helpers";
import type {
  BundleHost,
  MutateOptions,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

/** The host feature a refresh joins a step with (engine ADR 1004). */
export const JOIN_STEP_FEATURE = "document.mutate.amend@1";

/** How long the refresh of a write whose commit will name its step waits
 *  for that step before it runs as after any edit: a commit that never
 *  names one (refused, or a batch another planner refused) still reaches
 *  the page. */
export const STEP_WAIT_MS = 5_000;

/** How many recent commits remember the history moves seen with them. */
const COMMITS_KEPT = 64;

/** A step a document change committed, named when the change was seen. */
export interface NamedStep {
  /** The change's `appliedSeq`. */
  readonly seq: number;
  /** The undos and redos seen when it was named. */
  readonly moves: number;
}

/** The writes of one refresh. */
export interface StepWrites {
  /** The host the refresh writes through. */
  readonly host: BundleHost;
  /** The step's number now; `undefined` while none was named and nothing
   *  was written. */
  step(): number | undefined;
}

export interface RefreshSteps {
  /** Whether the host can join a write to a step. */
  readonly joins: boolean;
  /** The step a change committed (its `appliedSeq`), named now: a refresh
   *  that joins it later knows whether the history moved in between. */
  name(appliedSeq: number): NamedStep;
  /** Whether an undo or a redo ran since `step` was named: the step can no
   *  longer be joined, and the history already put the page where the step
   *  left it. */
  moved(step: NamedStep): boolean;
  /** The writes of one refresh: into the step `step` names, or, with none,
   *  into the step the refresh's first write makes. */
  begin(step?: number | NamedStep): StepWrites;
  /** Another document is open: it counts its own steps. */
  forget(): void;
  dispose(): void;
}

/** A view of `host` whose `document.mutate` is `mutate`; every other door
 *  is the host's own. */
export function withMutate(
  host: BundleHost,
  mutate: BundleHost["document"]["mutate"],
): BundleHost {
  const bound = (target: object, key: string | symbol): unknown => {
    const v = Reflect.get(target, key, target) as unknown;
    return typeof v === "function" ? v.bind(target) : v;
  };
  const document = new Proxy(host.document, {
    get: (target, key) => (key === "mutate" ? mutate : bound(target, key)),
  });
  return new Proxy(host, {
    get: (target, key) => (key === "document" ? document : bound(target, key)),
  });
}

/** A view of `host` whose `document.mutate` remembers the `appliedSeq` of
 *  the last write it applied (the step a chain record amends). */
export function seqTracking(host: BundleHost): {
  host: BundleHost;
  last(): number | undefined;
} {
  let last: number | undefined;
  const view = withMutate(host, async (m, options) => {
    const out = await host.document.mutate(m, options);
    if (out.applied && out.appliedSeq !== undefined) last = out.appliedSeq;
    return out;
  });
  return { host: view, last: () => last };
}

export function createRefreshSteps(host: BundleHost): RefreshSteps {
  const joins =
    typeof host.supports === "function" && host.supports(JOIN_STEP_FEATURE);
  /** Undos and redos seen: a join refused after one is not written. */
  let moves = 0;
  /** The undos and redos seen when each recent step was committed. */
  const committed = new Map<number, number>();
  const sub = joins
    ? host.document.onDidChange((e) => {
        if (e.kind === "undoApplied" || e.kind === "redoApplied") moves += 1;
        else if (typeof e.appliedSeq === "number") {
          committed.set(e.appliedSeq, moves);
          if (committed.size > COMMITS_KEPT)
            committed.delete(committed.keys().next().value!);
        }
      })
    : null;

  function begin(step?: number | NamedStep): StepWrites {
    const appliedSeq = typeof step === "object" ? step.seq : step;
    if (!joins) return { host, step: () => appliedSeq };
    let seq = appliedSeq;
    const since =
      typeof step === "object"
        ? step.moves
        : ((appliedSeq !== undefined ? committed.get(appliedSeq) : undefined) ??
          moves);
    let dropped: MutationOutcome | null = null;
    const landed = (out: MutationOutcome): MutationOutcome => {
      if (out.applied && typeof out.appliedSeq === "number")
        seq = out.appliedSeq;
      return out;
    };
    const mutate = async (
      m: MutationInput,
      options?: MutateOptions,
    ): Promise<MutationOutcome> => {
      if (dropped) return dropped;
      // A caller's own `amend` names the step it last wrote, which is this
      // view's step whenever it wrote through it.
      const into = seq ?? options?.amend;
      if (into === undefined)
        return landed(await host.document.mutate(m, options));
      const out = await host.document.mutate(m, { ...options, amend: into });
      if (out.applied || !isNotAmendable(out.error)) return landed(out);
      if (moves !== since) {
        host.log.debug(
          "refresh: an undo or a redo ran since its step was named; the page is the history's",
          out,
        );
        dropped = out;
        return out;
      }
      host.log.debug(
        "refresh: its step is no longer the last one; written as a step of its own",
        out,
      );
      const { amend: _joined, ...own } = options ?? {};
      return landed(await host.document.mutate(m, own));
    };
    return { host: withMutate(host, mutate), step: () => seq };
  }

  return {
    joins,
    name: (seq) => ({ seq, moves }),
    moved: (step) => moves !== step.moves,
    begin,
    forget: () => committed.clear(),
    dispose() {
      sub?.dispose();
    },
  };
}
