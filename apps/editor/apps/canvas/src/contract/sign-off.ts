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

// The sign-off (editor ADR 1246, engine ADR 1388): the one way a publication
// is approved in the editor. `signPublication` signs through the engine's
// rule (`paged.signOff`, what `paged sign-off` runs), keeps the approved
// state as the checkpoint "Approved" and, where the document is kept in the
// library, makes a release of it. `askSignOff` asks the person first: the
// contract panel's Approve and a plug-in's `host.publication.signOff`
// (extensions ADR 1114) both go through it, and nothing signs without the
// name they give. With no dialog mounted there is no one to ask, and it
// rejects.

import type { SignOffRequest, SignOffResult } from "@paged-media/plugin-api";
import {
  currentLibraryDocument,
  getLibrary,
  operationFeedbackOf,
  type PagedEditor,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { commitToLibrary } from "../app/library-save";
import { keepCheckpoint } from "../checkpoints/checkpoints";
import { documentRevision } from "../embed/revision";
import { preflightOnEngine } from "./engine-check";
import { writeContract } from "./actions";
import {
  contractOfMeta,
  upgradedExceptions,
  type PublicationContract,
} from "./model";
import { SignOffForm } from "./sign-off-form";
import {
  releaseName,
  SIGN_OFF,
  signOffChanged,
  type SignOffAnswer,
  type SignOffState,
} from "./sign-off-state";
import { contractStateOf } from "./source";

const M = defineMessages("app.signOff", {
  action: "sign off the publication",
  approved: "Approved by {by}: kept as the checkpoint “{name}”.",
  approvedNoCheckpoint:
    "Approved by {by}. Save the document to keep the approved state as a checkpoint.",
  released: "Approved by {by} and released as “{name}”.",
  awaiting: "Signed by {by}. A second person signs to approve it.",
  releaseFailed: "make the release “{name}”",
  checkpoint: "Approved",
  document: "document",
});

/** What stands in the way now — the panel's own assessment where it is up
 *  (the data's issues and the template's fields are in it), else the
 *  engine's check — and the errors the contract says nothing about. */
async function standing(
  paged: PagedEditor,
  contract: PublicationContract,
): Promise<{ blocking: string[]; other: string[] }> {
  const check = await preflightOnEngine(paged.client);
  if ("error" in check) throw new Error(check.error);
  const errors = check.findings.filter((f) => f.severity === "error");
  const ofContract = (f: { rule: string }) => f.rule.startsWith("contract");
  const { assessment } = contractStateOf(paged.scope);
  const upgraded = assessment
    ? upgradedExceptions(contract, assessment.checks)
    : contract;
  // The engine signs, and judges an exception by the findings it names.
  if (upgraded !== contract) await writeContract(paged, upgraded);
  return {
    blocking: assessment
      ? assessment.checks
          .filter((c) => c.level === "blocker")
          .map((c) => c.text)
      : errors.filter(ofContract).map((f) => f.message),
    other: errors.filter((f) => !ofContract(f)).map((f) => f.message),
  };
}

/** The pages' digest as a signature keeps it: the `combined` fold of
 *  `paged.digest()` in sixteen hex digits (engine ADR 1388's
 *  `pages_digest`). It is read from the reply's text, since a 64-bit
 *  number does not survive `JSON.parse`. Null when the engine does not
 *  answer it. */
export async function currentPagesDigest(client: {
  executeScript(source: string): Promise<{
    output: readonly string[];
    error?: string | null;
  }>;
}): Promise<string | null> {
  const reply = await client.executeScript("paged.digest()");
  if (reply.error) return null;
  const combined = /"combined"\s*:\s*(\d+)/.exec(reply.output[0] ?? "");
  return combined ? BigInt(combined[1]!).toString(16).padStart(16, "0") : null;
}

/** Who signed the pages as they are (`digest`), and who signed them as
 *  they were before a change: a signature on other pages does not count. */
export function signaturesOn(
  signatures: readonly { by: string; digest: string }[],
  digest: string | null,
): { current: string[]; retired: string[] } {
  const key = (name: string) =>
    name.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  const current: string[] = [];
  const retired: string[] = [];
  for (const s of signatures) {
    const into = digest === null || s.digest === digest ? current : retired;
    if (!into.some((n) => key(n) === key(s.by))) into.push(s.by);
  }
  return {
    current,
    retired: retired.filter((n) => !current.some((c) => key(c) === key(n))),
  };
}

/** Ask the person to sign the open document's publication off, and do it. */
export async function askSignOff(
  paged: PagedEditor,
  request: SignOffRequest = {},
  requester: string | null = null,
): Promise<SignOffResult> {
  const st = paged.scope.get(SIGN_OFF);
  if (st.surfaces === 0)
    throw new Error("this editor has no dialog to ask for a sign-off");
  if (st.busy) throw new Error("another sign-off is being decided");
  st.busy = true;
  try {
    return await ask(paged, st, request, requester);
  } finally {
    st.busy = false;
  }
}

async function ask(
  paged: PagedEditor,
  st: SignOffState,
  request: SignOffRequest,
  requester: string | null,
): Promise<SignOffResult> {
  const { scope, client } = paged;
  const contract = contractOfMeta(await client.documentMeta());
  if (!contract) return { signedOff: false, reason: "noContract", reasons: [] };
  const { blocking: reasons, other } = await standing(paged, contract);
  if (reasons.length > 0)
    return { signedOff: false, reason: "blocked", reasons };
  const signed = signaturesOn(
    contract.approval.signatures ?? [],
    await currentPagesDigest(client),
  );
  const answer = await new Promise<SignOffAnswer | null>((resolve) => {
    st.pending = {
      id: ++st.seq,
      Form: SignOffForm,
      requester,
      note: request.note ?? "",
      release: getLibrary(scope)
        ? releaseName(
            request.release ??
              `approved-${new Date().toISOString().slice(0, 10)}`,
          )
        : null,
      secondPerson: contract.approval.secondPerson === true,
      signedBy: signed.current,
      retired: signed.retired,
      revision: documentRevision(client),
      otherErrors: other,
      answer(a) {
        if (st.pending !== this) return;
        st.pending = null;
        signOffChanged(st);
        resolve(a);
      },
    };
    signOffChanged(st);
  });
  if (!answer) return { signedOff: false, reason: "declined", reasons: [] };
  return signPublication(paged, {
    ...answer,
    ...(request.dataErrors === undefined
      ? {}
      : { dataErrors: request.dataErrors }),
  });
}

/** The contract panel's Approve: the question, and a refusal said. */
export async function approvePublication(paged: PagedEditor): Promise<void> {
  const refused = (reason: string) =>
    operationFeedbackOf(paged.scope).report({
      action: t(M.action),
      outcome: "blocked",
      reason,
      document: "unchanged",
      key: "paged.contract|approve",
      source: "paged.contract",
    });
  try {
    const r = await askSignOff(paged);
    if (!r.signedOff && r.reason === "blocked") refused(r.reasons.join("; "));
  } catch (err) {
    refused(err instanceof Error ? err.message : String(err));
  }
}

/** What the engine's `paged.signOff` answers. */
interface EngineSignOff {
  status: "approved" | "awaitingSecond" | "blocked";
  by: string;
  reasons: string[];
  unchecked: string[];
  otherErrors: string[];
}

/** Sign as `answer.by`: the engine's rule, the checkpoint, the release. */
export async function signPublication(
  paged: PagedEditor,
  answer: SignOffAnswer & { dataErrors?: number },
): Promise<SignOffResult> {
  const { client, scope } = paged;
  const options = {
    by: answer.by,
    at: Date.now(),
    ...(answer.note.trim() ? { note: answer.note.trim() } : {}),
    ...(answer.dataErrors === undefined
      ? {}
      : { dataErrors: answer.dataErrors }),
  };
  const reply = await client.executeScript(
    `paged.signOff(${JSON.stringify(options)})`,
  );
  if (reply.error) throw new Error(reply.error);
  const signed = JSON.parse(reply.output[0] ?? "") as EngineSignOff;
  if (signed.status === "blocked")
    return { signedOff: false, reason: "blocked", reasons: signed.reasons };

  const feedback = operationFeedbackOf(scope);
  const report = (title: string) =>
    feedback.report({
      action: t(M.action),
      outcome: "success",
      title,
      key: "paged.contract|approve",
      source: "paged.contract",
    });
  const result = {
    signedOff: true as const,
    status: signed.status,
    by: signed.by,
    unchecked: signed.unchecked,
    otherErrors: signed.otherErrors,
  };
  if (signed.status === "awaitingSecond") {
    report(t(M.awaiting, { by: signed.by }));
    return { ...result, release: null };
  }
  const release = await releaseOf(paged, answer.release);
  const name = t(M.checkpoint);
  const kept = await keepCheckpoint(paged, name, "approved").then(
    () => true,
    () => false,
  );
  report(
    release
      ? t(M.released, { by: signed.by, name: release.name })
      : kept
        ? t(M.approved, { by: signed.by, name })
        : t(M.approvedNoCheckpoint, { by: signed.by }),
  );
  return { ...result, release };
}

/** The open document, approval and all, committed to its library document
 *  and released as `name`. Null without a library, or when it cannot be
 *  made, which is said: the approval stands either way. */
async function releaseOf(
  { client, scope }: PagedEditor,
  name: string | null,
): Promise<{ name: string; commit: string } | null> {
  const library = getLibrary(scope);
  const wanted = name === null ? "" : releaseName(name);
  if (!library || !wanted) return null;
  try {
    const saved = await commitToLibrary(
      scope,
      await client.exportPaged(),
      t(M.document),
    );
    const doc = currentLibraryDocument(scope);
    if (saved === "canceled" || !saved?.head || !doc) return null;
    await library.release(doc.id, wanted, saved.head);
    return { name: wanted, commit: saved.head };
  } catch (err) {
    operationFeedbackOf(scope).report({
      action: t(M.releaseFailed, { name: wanted }),
      outcome: "blocked",
      reason: err instanceof Error ? err.message : String(err),
      document: "unchanged",
      key: "paged.contract|release",
      source: "paged.contract",
    });
    return null;
  }
}
