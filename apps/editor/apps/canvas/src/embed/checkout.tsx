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

// The customer's review, basket and receipt in an embedded editor (the
// brief's 14.07, 14.08 and 14.09; editor ADR 1253), shown by the form when
// a job session runs. The review shows the current proof and the host's
// price; a new price or a new revision asks for the review again. Add to
// basket approves what is shown and submits it through the session: one
// request, never two, and the button waits while it is pending. An
// unanswered request is looked up before a retry is offered. The receipt
// shows only for the shop's acknowledgement of this very request.
//
// Words of a shop only where there is one (amendment of 2026-12-30): a host
// that takes submissions and sends no price gets "Submit", and one that
// takes none gets no checkout at all (the form ends with Save and Export).

import {
  useEffect,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from "react";

import { space } from "@paged-media/panel-kit";
import {
  touchTargetStyle,
  useEditorScope,
  useRegistries,
  useRegistryView,
  useTouchSized,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { jobSessionStore } from "./job-scope";
import type { JobSession } from "./job-session";

export const CHECKOUT = defineMessages("embed.checkout", {
  review: "Review your order",
  reviewPlain: "Review and submit",
  proofChecking: "Checking the proof…",
  proofReady: "Proof checked for this version",
  proofBlocked: "The proof cannot be checked yet: complete the form first.",
  quote: "{quantity} {unit}, {total}",
  quoteUnit: "items",
  stock: "Stock: {stock}",
  priceChanged: "The price changed. Review it again before you add it.",
  designChanged: "The design changed. Review it again before you add it.",
  paused:
    "This design is paused while the shop opens another one. Nothing can be added now.",
  designChangedPlain: "The design changed. Review it again before you submit.",
  pausedPlain:
    "This design is paused while another one opens. Nothing can be submitted now.",
  add: "Add to basket",
  adding: "Adding to your basket…",
  submit: "Submit",
  submitting: "Submitting…",
  unconfirmed: "The shop has not confirmed this yet.",
  unconfirmedPlain: "There is no confirmation yet.",
  checkStatus: "Check status",
  checking: "Checking with the shop…",
  checkingPlain: "Checking…",
  retry: "Try again",
  refused: "The shop did not accept this: {reason}",
  refusedPlain: "This was not accepted: {reason}",
  refusedNoReason: "The shop did not accept this.",
  refusedPlainNoReason: "This was not accepted.",
  download: "Download PDF",
  added: "Added to your basket",
  submitted: "Submitted",
  receipt: "{quantity} {unit}, {total}, proof {proof}",
  receiptPlain: "Proof {proof}",
  reference: "Reference {reference}",
  viewBasket: "View basket",
  close: "Close",
  backToForm: "Back to the form",
});

/** The form's checkout, when the editor runs a job session; else null. */
export function JobCheckout({
  onBack,
}: {
  onBack(): void;
}): ReactElement | null {
  const store = jobSessionStore(useEditorScope());
  const session = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!session) return null;
  return <Checkout session={session} onBack={onBack} />;
}

function Checkout({
  session,
  onBack,
}: {
  session: JobSession;
  onBack(): void;
}): ReactElement {
  const strings = useStrings();
  const registries = useRegistries();
  // What is offered can change while the review is open (a permission
  // withdrawn).
  const commands = useRegistryView(registries.commands);
  const touch = touchTargetStyle(useTouchSized());
  const snap = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
    session.snapshot,
  );
  const revision = snap.tag?.revision ?? null;
  // The proof of what is on screen now: checked again after every edit.
  useEffect(() => {
    if (revision !== null) void session.checkProof();
  }, [session, revision]);
  const { review, submission, verification } = snap;
  const quote = review.quote;
  /** A shop's words, or plain ones where no price was sent. */
  const say = (shop: string, plain: string) => strings.t(quote ? shop : plain);
  const offers = (id: string) =>
    commands.get(id) !== undefined && commands.offered?.(id) !== false;
  const paused =
    !verification.submission.open &&
    (verification.submission.reason === "jobFailed" ||
      verification.submission.reason === "jobPending");
  const primary: CSSProperties = {
    ...button,
    ...touch,
    background: "var(--pg-primary)",
    color: "var(--pg-primary-fg)",
  };
  const back = (
    <button
      type="button"
      data-checkout-back=""
      style={{ ...button, ...touch }}
      onClick={onBack}
    >
      {strings.t(CHECKOUT.backToForm)}
    </button>
  );

  // The receipt is of the design as it was confirmed: once it is edited,
  // the review is of the edited one.
  if (
    submission.state === "confirmed" &&
    submission.request.revision === revision
  ) {
    const ack = submission.ack;
    const quantity = ack.quantity ?? quote?.quantity;
    const total = ack.total ?? quote?.total;
    const proof = shortProof(ack.proofId ?? submission.request.proofId);
    return (
      <div data-checkout-receipt="" role="status" style={box}>
        <strong style={{ fontSize: "var(--dock-text)" }}>
          {say(CHECKOUT.added, CHECKOUT.submitted)}
        </strong>
        <span className="pg-value" style={{ fontSize: "var(--dock-text)" }}>
          {quantity !== undefined && total !== undefined
            ? strings.t(CHECKOUT.receipt, {
                quantity: String(quantity),
                unit: ack.unit ?? quote?.unit ?? strings.t(CHECKOUT.quoteUnit),
                total,
                proof,
              })
            : strings.t(CHECKOUT.receiptPlain, { proof })}
        </span>
        {ack.reference && (
          <span style={{ fontSize: "var(--dock-text)" }}>
            {strings.t(CHECKOUT.reference, { reference: ack.reference })}
          </span>
        )}
        <div style={{ display: "flex", gap: space[2], flexWrap: "wrap" }}>
          {offers("paged.host.close") && (
            <button
              type="button"
              data-checkout-view-basket=""
              style={primary}
              onClick={() =>
                void registries.commands.invoke("paged.host.close")
              }
            >
              {say(CHECKOUT.viewBasket, CHECKOUT.close)}
            </button>
          )}
          {back}
        </div>
      </div>
    );
  }

  return (
    <div data-checkout-review="" style={box}>
      <strong style={{ fontSize: "var(--dock-text)" }}>
        {say(CHECKOUT.review, CHECKOUT.reviewPlain)}
      </strong>
      <span data-checkout-proof="" style={{ fontSize: "var(--dock-text)" }}>
        {review.proofId
          ? strings.t(CHECKOUT.proofReady)
          : revision === null
            ? strings.t(CHECKOUT.proofBlocked)
            : strings.t(CHECKOUT.proofChecking)}
      </span>
      {quote ? (
        <span
          data-checkout-quote=""
          className="pg-value"
          style={{ fontSize: "var(--dock-text)" }}
        >
          {strings.t(CHECKOUT.quote, {
            quantity: String(quote.quantity),
            unit: quote.unit ?? strings.t(CHECKOUT.quoteUnit),
            total: quote.total,
          })}
          {quote.stock
            ? ` · ${strings.t(CHECKOUT.stock, { stock: quote.stock })}`
            : ""}
        </span>
      ) : null}
      {quote?.terms ? (
        <span
          data-checkout-terms=""
          style={{ fontSize: "var(--dock-text-2)", whiteSpace: "pre-line" }}
        >
          {quote.terms}
        </span>
      ) : null}
      {review.changed && (
        <span
          data-checkout-changed={review.changed}
          role="alert"
          style={notice}
        >
          {strings.t(
            review.changed === "quote"
              ? CHECKOUT.priceChanged
              : quote
                ? CHECKOUT.designChanged
                : CHECKOUT.designChangedPlain,
          )}
        </span>
      )}
      {paused && (
        <span data-checkout-paused="" role="alert" style={notice}>
          {say(CHECKOUT.paused, CHECKOUT.pausedPlain)}
        </span>
      )}
      {submission.state === "refused" && (
        <span role="alert" style={notice}>
          {submission.reason
            ? strings.t(quote ? CHECKOUT.refused : CHECKOUT.refusedPlain, {
                reason: submission.reason,
              })
            : say(CHECKOUT.refusedNoReason, CHECKOUT.refusedPlainNoReason)}
        </span>
      )}
      {submission.state === "unconfirmed" && (
        <span data-checkout-unconfirmed="" role="alert" style={notice}>
          {say(CHECKOUT.unconfirmed, CHECKOUT.unconfirmedPlain)}
        </span>
      )}
      <div style={{ display: "flex", gap: space[2], flexWrap: "wrap" }}>
        {submission.state === "unconfirmed" ? (
          submission.retryable ? (
            <button
              type="button"
              data-checkout-retry=""
              style={primary}
              onClick={() => void session.retry()}
            >
              {strings.t(CHECKOUT.retry)}
            </button>
          ) : (
            <button
              type="button"
              data-checkout-status=""
              style={primary}
              onClick={() => void session.checkStatus()}
            >
              {strings.t(CHECKOUT.checkStatus)}
            </button>
          )
        ) : (
          <button
            type="button"
            data-checkout-add=""
            style={primary}
            disabled={
              paused ||
              !review.proofId ||
              submission.state === "pending" ||
              submission.state === "checking"
            }
            aria-busy={submission.state === "pending" || undefined}
            onClick={() => {
              session.approve();
              session.submit();
            }}
          >
            {submission.state === "pending"
              ? say(CHECKOUT.adding, CHECKOUT.submitting)
              : submission.state === "checking"
                ? say(CHECKOUT.checking, CHECKOUT.checkingPlain)
                : say(CHECKOUT.add, CHECKOUT.submit)}
          </button>
        )}
        {quote?.allowDownload && offers("paged.file.exportPdf") && (
          <button
            type="button"
            data-checkout-download=""
            style={{ ...button, ...touch }}
            onClick={() =>
              void registries.commands.invoke("paged.file.exportPdf")
            }
          >
            {strings.t(CHECKOUT.download)}
          </button>
        )}
        {back}
      </div>
    </div>
  );
}

/** The proof id's last part, enough to tell two apart in a receipt. */
function shortProof(proofId: string): string {
  const parts = proofId.split("/");
  return parts.slice(1, 3).join("/") || proofId;
}

const button: CSSProperties = {
  padding: `0 ${space[3]}`,
  minHeight: 32,
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--pg-border)",
  background: "transparent",
  color: "var(--pg-fg)",
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
};

const box: CSSProperties = {
  display: "grid",
  gap: space[2],
  padding: space[2],
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--pg-border)",
};

const notice: CSSProperties = {
  fontSize: "var(--dock-text)",
  padding: space[2],
  borderRadius: "var(--radius-md)",
  background: "var(--pg-warning-bed)",
  color: "var(--pg-warning-fg)",
};
