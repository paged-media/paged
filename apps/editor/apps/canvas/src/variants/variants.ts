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

// Layout variants (editor ADR 1235; the UX strategy's Concept D): a layout
// branched into named alternatives — compact, image-heavy, long description
// — without duplicating the document. A variant is a draft ref of the
// document's repository, branched from main, so it shares main's history
// and stores each part once; opening one makes the editor's saves commit
// there. Promoting one makes it the main layout as a new version of main.
// Shared style and picture changes reach a variant only by an explicit
// "apply to variants", after a preview of exactly what it will change; a
// style or picture the variant changed itself is its own override and is
// kept. Distinct from undo: a variant is a layout kept side by side, not a
// step back.

import type { CanvasClient, Mutation, WorkerToMain } from "@paged-media/client";
import type { DocumentEntry, VariantEntry } from "@paged-media/repository";
import {
  currentLibraryDocument,
  currentLibraryRef,
  getLibrary,
  libraryChanged,
  operationFeedbackOf,
  openLibraryDocument,
  saveDoorsOf,
  saveStateOf,
  sessionOfLibraryDocument,
  type EditorScope,
  type PagedEditor,
} from "@paged-media/shell";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages, t } from "@paged-media/strings";

import { mayReplaceOpen } from "../checkpoints/checkpoints";
import { openSideDocument } from "../compare/side-engine";
import { layoutFacts, readLayoutFacts } from "./layouts";
import {
  isEmptyPlan,
  localDecisions,
  planSharedChanges,
  readSharedFacts,
  stillAsReviewed,
  styleOps,
  type LocalDecision,
  type SharedPlan,
} from "./shared-changes";

const M = defineMessages("app.variants", {
  notInLibrary:
    "Save the document first: variants are kept with its versions in the library.",
  notSaved: "the library did not take it",
  create: "make the variant {name}",
  created: "Variant {name} made from this layout. Open it to work on it.",
  open: "Opening {name}",
  main: "Main layout",
  promote: "make {name} the main layout",
  beforePromote: "Before promoting {name}",
  promoted:
    "{name} is the main layout now. What was open is kept as the checkpoint {before}.",
  promotedOnly: "{name} is the main layout now.",
  apply: "apply shared changes to {name}",
  applied:
    "{count, plural, one {# shared change} other {# shared changes}} applied to {name}, as a new version of it.",
  appliedOpen:
    "{count, plural, one {# shared change} other {# shared changes}} applied to {name}. Undo takes the step back; Save keeps it.",
  moved: "{name} was changed since the review. Review its changes again.",
  noEngine: "other versions cannot be opened here",
  appliedMessage: "Apply shared changes from main",
});

export const VARIANT_WORDS = M;

/** The library document and its client, or why there is none. */
function libraryDoc(paged: PagedEditor): {
  library: NonNullable<ReturnType<typeof getLibrary>>;
  doc: DocumentEntry;
} {
  const library = getLibrary(paged.scope);
  const doc = currentLibraryDocument(paged.scope);
  if (!library || !doc) throw new Error(t(M.notInLibrary));
  return { library, doc };
}

/** Branch the open layout into a variant named `name` (main stays open). */
export async function createVariant(
  paged: PagedEditor,
  name: string,
): Promise<VariantEntry | null> {
  const feedback = operationFeedbackOf(paged.scope);
  const action = t(M.create, { name });
  try {
    const { library, doc } = libraryDoc(paged);
    const variant = await library.createVariant(
      doc.id,
      name,
      await paged.client.exportPaged(),
    );
    libraryChanged(paged.scope);
    feedback.report({
      action,
      outcome: "success",
      title: t(M.created, { name: variant.name }),
      key: "paged.variants|create",
      source: "paged.variants",
    });
    return variant;
  } catch (err) {
    feedback.report({
      action,
      outcome: "blocked",
      reason: err instanceof Error ? err.message : String(err),
      document: "unchanged",
      source: "paged.variants",
    });
    return null;
  }
}

/** Open `variant` (null: the main layout) in place of the open layout.
 *  The replace question asks first when the open one has unsaved work. */
export async function openVariant(
  paged: PagedEditor,
  variant: VariantEntry | null,
): Promise<boolean> {
  const { doc } = libraryDoc(paged);
  return openLibraryDocument(paged, doc, {
    action: t(M.open, { name: variant?.name ?? t(M.main) }),
    replace: true,
    target: variant?.ref ?? "main",
    ...(variant ? { variant: variant.ref } : {}),
  });
}

/** Make `variant` the main layout, as a new version of main. The open
 *  layout is kept as a checkpoint first; the main layout opens after. */
export async function promoteVariant(
  paged: PagedEditor,
  variant: VariantEntry,
): Promise<boolean> {
  const { library, doc } = libraryDoc(paged);
  const before = t(M.beforePromote, { name: variant.name });
  const action = t(M.promote, { name: variant.name });
  const may = await mayReplaceOpen(paged, before, action);
  if (may === "stay") return false;
  await library.promoteVariant(doc.id, variant.slug);
  const opened = await openLibraryDocument(paged, doc, {
    action,
    confirmed: true,
    replace: true,
  });
  if (opened)
    operationFeedbackOf(paged.scope).report({
      action,
      outcome: "success",
      prominent: true,
      title:
        may === "kept"
          ? t(M.promoted, { name: variant.name, before })
          : t(M.promotedOnly, { name: variant.name }),
      key: "paged.variants|promote",
      source: "paged.variants",
    });
  return opened;
}

/** Is the open document a variant (its ref) or the main layout (null)? */
export function openLayout(paged: PagedEditor): string | null {
  return currentLibraryRef(paged.scope);
}

/** Keep the open document in this browser's library under `name` (its
 *  first version) and branch the layout into the variant `variantName`
 *  (Direct Layout 18.10): the library is where later saves go. Null when
 *  the library did not take it, which is said. */
export async function saveAndCreateVariant(
  paged: PagedEditor,
  name: string,
  variantName: string,
): Promise<VariantEntry | null> {
  const doors = saveDoorsOf(paged.scope);
  if (!currentLibraryDocument(paged.scope)) await doors?.toLibrary(name);
  if (currentLibraryDocument(paged.scope))
    return createVariant(paged, variantName);
  operationFeedbackOf(paged.scope).report({
    action: t(M.create, { name: variantName }),
    outcome: "blocked",
    reason: t(M.notSaved),
    document: "unchanged",
    source: "paged.variants",
  });
  return null;
}

// ── shared changes ──────────────────────────────────────────────────────

/** Read `target` of the library document in a second engine. */
async function withSide<T>(
  paged: PagedEditor,
  target: string,
  read: (client: CanvasClient) => Promise<T>,
): Promise<T> {
  const { library, doc } = libraryDoc(paged);
  const side = await openSideDocument(
    paged.scope,
    await library.exportPaged(doc.id, target),
  );
  if (!side) throw new Error(t(M.noEngine));
  try {
    return await read(side.client);
  } finally {
    side.dispose();
  }
}

/** The document open in this editor that is the layout `ref` (null: main)
 *  of the library document `docId`: the one on screen or another tab's. */
function openDocumentOf(
  paged: PagedEditor,
  docId: string,
  ref: string | null,
): { client: CanvasClient; scope: EditorScope } | null {
  if (
    currentLibraryDocument(paged.scope)?.id === docId &&
    currentLibraryRef(paged.scope) === ref
  )
    return { client: paged.client, scope: paged.scope };
  return sessionOfLibraryDocument(paged.scope, docId, ref);
}

/** What main changed since a variant was made, against what the variant
 *  decided itself. */
export interface SharedReview {
  variant: VariantEntry;
  plan: SharedPlan;
  local: LocalDecision[];
  /** Main is open with edits its saved version does not hold: they are
   *  not in the plan. */
  mainUnsaved: boolean;
  /** The variant is open: the changes go into the open document. */
  variantOpen: boolean;
}

/** Read what `variant` could take from main's saved version `main`: three
 *  states, each in a second engine, except the variant's own when it is
 *  open (its edits are then as they are on screen). Reads only. */
export async function reviewSharedChanges(
  paged: PagedEditor,
  variant: VariantEntry,
  main: string,
): Promise<SharedReview> {
  const { doc } = libraryDoc(paged);
  const { scope } = paged;
  const open = openDocumentOf(paged, doc.id, variant.ref);
  const base = await layoutFacts(scope, doc.id, variant.base);
  const now = await layoutFacts(scope, doc.id, main);
  const theirs = open
    ? await readLayoutFacts(open.client)
    : await layoutFacts(scope, doc.id, variant.head ?? variant.base);
  if (!base || !now || !theirs) throw new Error(t(M.noEngine));
  const openMain = openDocumentOf(paged, doc.id, null);
  return {
    variant,
    plan: planSharedChanges(base.shared, now.shared, theirs.shared),
    local: localDecisions(base, now, theirs),
    mainUnsaved: openMain !== null && saveStateOf(openMain.scope).get().dirty,
    variantOpen: open !== null,
  };
}

/** The bytes of the pictures a plan replaces, from main's saved version. */
async function pictureBytes(
  paged: PagedEditor,
  plan: SharedPlan,
): Promise<Map<string, Uint8Array>> {
  const bytes = new Map<string, Uint8Array>();
  if (plan.pictures.length === 0) return bytes;
  await withSide(paged, "main", async (main) => {
    for (const p of plan.pictures) {
      const reply: WorkerToMain = await main.send({
        kind: "requestPlacedAssetBytes",
        payload: { elementId: p.frame },
      });
      if (reply.kind === "placedAssetBytes" && reply.payload.found)
        bytes.set(p.frame, Uint8Array.from(reply.payload.encoded));
    }
  });
  return bytes;
}

/** Write a plan into the document `client` holds. Throws with the
 *  engine's words when it refuses a change. */
async function writePlan(
  client: CanvasClient,
  plan: SharedPlan,
  bytes: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  const took = (reply: WorkerToMain) => {
    if (reply.kind === "mutationFailed")
      throw new Error(refusalText(reply.payload.error));
  };
  const ops = styleOps(plan);
  if (ops.length)
    took(
      await client.mutate(
        ops.length === 1 ? ops[0]! : { op: "batch", args: { ops } },
      ),
    );
  for (const p of plan.pictures) {
    const elementId = String(p.element.id);
    const picture = bytes.get(p.frame);
    took(
      picture
        ? await client.mutateWithBytes(
            { op: "relinkImage", args: { elementId, uri: p.to, bytes: [] } },
            picture,
          )
        : await client.mutate({
            op: "relinkImage",
            args: { elementId, uri: p.to },
          } as Mutation),
    );
  }
}

/** Write a plan into an open document as one undo step; a refusal takes
 *  back what was written. */
async function writeOneStep(
  client: CanvasClient,
  plan: SharedPlan,
  bytes: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  client.beginUndoGroup();
  const refused = await writePlan(client, plan, bytes).then(
    () => null,
    (err: unknown) => err,
  );
  if (refused === null) {
    await client.endUndoGroup();
    return;
  }
  await client.abandonUndoGroup();
  throw refused;
}

/** Apply a plan to its variant. A variant that is open takes it as one
 *  undo step of its document; else it is opened in a second engine,
 *  changed there and saved as a new version of it, and no open document is
 *  touched. Resolves true once applied; a refusal is said and changes
 *  nothing. */
export async function applySharedChanges(
  paged: PagedEditor,
  variant: VariantEntry,
  plan: SharedPlan,
): Promise<boolean> {
  if (isEmptyPlan(plan)) return false;
  const feedback = operationFeedbackOf(paged.scope);
  const { name } = variant;
  const count = plan.styles.length + plan.pictures.length;
  const told = {
    action: t(M.apply, { name }),
    key: "paged.variants|apply",
    source: "paged.variants",
  };
  try {
    const title = (await carryOver(paged, variant, plan))
      ? t(M.appliedOpen, { name, count })
      : t(M.applied, { name, count });
    feedback.report({ ...told, outcome: "success", title });
    return true;
  } catch (err) {
    feedback.report({
      ...told,
      outcome: "blocked",
      reason: err instanceof Error ? err.message : String(err),
      document: "unchanged",
    });
    return false;
  }
}

/** Resolves true when the variant was open and took the plan there. */
async function carryOver(
  paged: PagedEditor,
  variant: VariantEntry,
  plan: SharedPlan,
): Promise<boolean> {
  const { library, doc } = libraryDoc(paged);
  const bytes = await pictureBytes(paged, plan);
  const open = openDocumentOf(paged, doc.id, variant.ref);
  // What the review read is what is changed: not an edit made since.
  if (open) {
    if (!stillAsReviewed(plan, await readSharedFacts(open.client)))
      throw new Error(t(M.moved, { name: variant.name }));
    await writeOneStep(open.client, plan, bytes);
    return true;
  }
  const head = (await library.refs(doc.id))[variant.ref] ?? null;
  if (head !== variant.head || head === null)
    throw new Error(t(M.moved, { name: variant.name }));
  const next = await withSide(paged, head, async (side) => {
    await writePlan(side, plan, bytes);
    return side.exportPaged();
  });
  await library.save(doc.id, next, t(M.appliedMessage), variant.ref);
  return false;
}
