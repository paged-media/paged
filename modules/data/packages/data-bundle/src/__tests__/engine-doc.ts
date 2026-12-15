// A fake of the engine's `doc.dataApply` (PM-0023 D9) for the session specs
// whose fake host models the document's fields as mutations. A `fieldValues`
// handover becomes ONE batch of its writes — `setFieldValue`, or a `set` on a
// text variable's contents — in the order handed over, with the document
// label (`docLabel`) as its last child, sent to the fake host's own `mutate`
// as the engine applies them; the order and the dropping of a refused write
// are the engine's, proven in `paged-script` `data_variable.rs`. Other kinds
// are recorded and answered with an empty report.

import type { Mutation } from "@paged-media/plugin-api";

interface Write {
  key: string;
  value: string | null;
  story: string;
  offset: number;
  variable?: string;
}

export interface EngineDocOptions {
  /** Why the fake engine refuses this write, or null to write it. */
  refuse?: (w: Write) => string | null;
}

export function engineDoc(
  host: { document: { mutate: (m: Mutation) => Promise<unknown> } },
  opts: EngineDocOptions = {},
) {
  const handed: Record<string, unknown>[] = [];
  const doc = {
    dataApply: async (o: { lowered?: Record<string, unknown> }) => {
      const lowered = o?.lowered ?? {};
      handed.push(lowered);
      if (lowered.kind !== "fieldValues") return {};
      const writes = (lowered.writes as Write[]) ?? [];
      const skipped: (Write & { error: string })[] = [];
      const kept: Write[] = [];
      for (const w of writes) {
        const why = opts.refuse?.(w) ?? null;
        if (why) skipped.push({ ...w, error: why });
        else kept.push(w);
      }
      if (kept.length === 0) return { written: 0, skipped };
      const ops: Mutation[] = kept.map((w) =>
        w.variable
          ? ({
              op: "set",
              args: {
                address: `textVariable:${w.variable}`,
                path: "textVariableContents",
                value: { type: "text", value: w.value ?? `<${w.key}>` },
              },
            } as Mutation)
          : ({
              op: "setFieldValue",
              args: { storyId: w.story, offset: w.offset, value: w.value },
            } as Mutation),
      );
      const label = lowered.docLabel as
        { key: string; value: string } | undefined;
      if (label)
        ops.push({
          op: "setDocumentMetadata",
          args: label,
        } as Mutation);
      const out = (await host.document.mutate(
        ops.length === 1
          ? ops[0]!
          : ({ op: "batch", args: { ops } } as Mutation),
      )) as { applied?: boolean; error?: unknown };
      if (out?.applied === false)
        throw new Error(
          `the field writes were refused: ${JSON.stringify(out.error)}`,
        );
      return {
        written: kept.length,
        skipped,
        ...(label ? { label: "written" } : {}),
      };
    },
  };
  return { doc, handed };
}
