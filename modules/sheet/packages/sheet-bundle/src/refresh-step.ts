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
// On a host without `document.mutate.amend@1` the view is the host itself.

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
  /** The writes of one refresh: into the step `appliedSeq` names, or, with
   *  none, into the step the refresh's first write makes. */
  begin(appliedSeq?: number): StepWrites;
  dispose(): void;
}

/** Is a refused outcome's error the engine's `notAmendable`? (It is the
 *  `mutationFailed` payload, `{ error: { kind, details } }`.) */
export function isNotAmendable(error: unknown): boolean {
  const inner =
    error && typeof error === "object"
      ? ((error as { error?: unknown }).error ?? error)
      : null;
  return (
    !!inner &&
    typeof inner === "object" &&
    (inner as { kind?: unknown }).kind === "notAmendable"
  );
}

/** A view of `host` whose `document.mutate` is `mutate`; every other door
 *  is the host's own. */
function withMutate(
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
  const sub = joins
    ? host.document.onDidChange((e) => {
        if (e.kind === "undoApplied" || e.kind === "redoApplied") moves += 1;
      })
    : null;

  function begin(appliedSeq?: number): StepWrites {
    if (!joins) return { host, step: () => appliedSeq };
    let seq = appliedSeq;
    const since = moves;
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
    begin,
    dispose() {
      sub?.dispose();
    },
  };
}
