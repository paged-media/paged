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
// brief's 14.08 and 14.09; editor ADR 1253), over the mounted shell and a
// real engine: the basket action waits while its request is pending, an
// unanswered request is looked up before anything is sent again, and the
// receipt shows only for the shop's acknowledgement of this very request.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { hostCommands } from "../../src/app/instance";
import { JobCheckout } from "../../src/embed/checkout";
import { TemplateFormPanel } from "../../src/panels/data/template/form-panel";
import { setJobSession } from "../../src/embed/job-scope";
import { permissionDenials } from "../../src/embed/permissions";
import { createJobSession, type JobSession } from "../../src/embed/job-session";
import type {
  SubmitAck,
  SubmitRequest,
  SubmitStatus,
} from "../../src/embed/submission";
import { mountShell, settle } from "./shell-fixture";
import { disposeClients, templateBytes } from "./template-fixture";

const sessions: JobSession[] = [];
afterEach(() => {
  cleanup();
  for (const s of sessions.splice(0)) s.dispose();
  disposeClients();
});

/** A shop: one basket line per idempotency key. */
function shop() {
  const s = {
    lines: new Map<string, SubmitRequest>(),
    requests: [] as SubmitRequest[],
    reply: "ack" as "ack" | "drop" | "later",
    closed: 0,
    async submit(request: SubmitRequest): Promise<SubmitAck | void> {
      s.requests.push(request);
      s.lines.set(request.idempotencyKey, request);
      if (s.reply === "drop") return new Promise<never>(() => {});
      if (s.reply === "later") return undefined;
      return ack(request);
    },
    status(requestId: string): SubmitStatus {
      const line = [...s.lines.values()].find((r) => r.requestId === requestId);
      return line
        ? { requestId, state: "accepted", ack: ack(line) }
        : { requestId, state: "unknown" };
    },
  };
  const ack = (request: SubmitRequest): SubmitAck => ({
    requestId: request.requestId,
    accepted: true,
    proofId: request.proofId,
    quantity: 250,
    unit: "cards",
    total: "€39.00",
    currency: "EUR",
  });
  return s;
}

async function customer(
  host: ReturnType<typeof shop>,
  children = <JobCheckout onBack={() => {}} />,
  /** What the host leaves out: its price, its status lookup, its submit. */
  without: readonly ("quote" | "status" | "submit")[] = [],
) {
  const card = await templateBytes([
    { name: "name", maxLength: 24, required: true },
  ]);
  const m = await mountShell([], {
    bytes: card,
    role: "filler",
    children,
  });
  const session = createJobSession({
    client: m.client,
    open: async () => ({ landed: true }),
    pages: () => m.paged.document.handle?.pageIds ?? [],
    role: () => "filler",
    ...(without.includes("submit") ? {} : { submit: (r) => host.submit(r) }),
    ...(without.includes("status")
      ? {}
      : { submitStatus: (id) => host.status(id) }),
    // Long enough for the assertions on the pending request to run first.
    timeoutMs: 1_000,
    emit: () => {},
    watch: (listener) => m.client.subscribe(() => listener()),
  });
  sessions.push(session);
  session.ready();
  await session.adopt("A", "business-cards", { name: "Ada Lovelace" });
  if (!without.includes("quote"))
    session.setQuote({
      quoteId: "q-250",
      quantity: 250,
      unit: "cards",
      total: "€39.00",
      currency: "EUR",
      terms: "Printed in 3 days. No returns on personalised cards.",
      allowDownload: true,
    });
  // The shop's Close is the receipt's View basket.
  await act(async () => {
    for (const c of hostCommands(
      { close: () => void (host.closed += 1), submit: () => {} },
      m.scope,
    ))
      m.registries.commands.register(c);
    setJobSession(m.scope, session);
  });
  await settle();
  return { m, session };
}

const q = (m: { root: HTMLElement }, sel: string) =>
  m.root.querySelector<HTMLButtonElement>(sel);

describe("the basket and the receipt", () => {
  test("DL-14.08 — a double-clicked basket action, the shop accepts the first request and its reply is lost: Check status finds it, and exactly one set of 250 cards is in the basket", async () => {
    const host = shop();
    const { m } = await customer(host);
    await settle();
    expect(q(m, "[data-checkout-proof]")?.textContent).toBe(
      "Proof checked for this version",
    );
    const add = q(m, "[data-checkout-add]")!;
    expect(add.disabled).toBe(false);
    host.reply = "drop";
    await act(async () => {
      fireEvent.click(add);
      fireEvent.click(add);
    });
    await settle();
    // One request; the button waits while it is pending.
    expect(host.requests).toHaveLength(1);
    expect(q(m, "[data-checkout-add]")?.disabled).toBe(true);
    expect(q(m, "[data-checkout-add]")?.textContent).toBe(
      "Adding to your basket…",
    );
    // The reply never comes: unconfirmed, and the status is asked first.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1_100));
    });
    await settle();
    expect(q(m, "[data-checkout-unconfirmed]")).not.toBeNull();
    expect(q(m, "[data-checkout-retry]")).toBeNull();
    await act(async () => {
      fireEvent.click(q(m, "[data-checkout-status]")!);
    });
    await settle();
    // The shop had it: confirmed without sending it again.
    expect(host.requests).toHaveLength(1);
    expect(host.lines.size).toBe(1);
    expect([...host.lines.values()][0]).toMatchObject({
      jobId: "A",
      quoteId: "q-250",
    });
    expect(q(m, "[data-checkout-receipt]")?.textContent).toContain(
      "250 cards, €39.00",
    );
    m.unmount();
  });

  test("DL-14.09 — an acknowledgement of another request shows no receipt; the matching one does, and View basket leads to its single line", async () => {
    const host = shop();
    const { m, session } = await customer(host);
    await settle();
    host.reply = "later";
    await act(async () => {
      fireEvent.click(q(m, "[data-checkout-add]")!);
    });
    await settle();
    expect(host.requests).toHaveLength(1);
    const request = host.requests[0]!;
    // Another request's acknowledgement first.
    await act(async () => {
      expect(
        session.acknowledge({
          requestId: "req-of-another-tab",
          accepted: true,
          quantity: 500,
        }),
      ).toBe(false);
    });
    await settle();
    expect(q(m, "[data-checkout-receipt]")).toBeNull();
    // The matching one: the receipt keeps the product, proof, quantity and
    // amount together.
    await act(async () => {
      expect(
        session.acknowledge({
          requestId: request.requestId,
          accepted: true,
          proofId: request.proofId,
          quantity: 250,
          unit: "cards",
          total: "€39.00",
          reference: "FW-0412",
        }),
      ).toBe(true);
    });
    await settle();
    const receipt = q(m, "[data-checkout-receipt]");
    expect(receipt?.getAttribute("role")).toBe("status");
    expect(receipt?.textContent).toContain("Added to your basket");
    expect(receipt?.textContent).toContain("250 cards, €39.00");
    expect(receipt?.textContent).toContain("Reference FW-0412");
    // View basket: the shop's own page, with one line, and no question
    // about leaving a design the shop has just confirmed.
    await act(async () => {
      fireEvent.click(q(m, "[data-checkout-view-basket]")!);
    });
    await settle();
    expect(host.closed).toBe(1);
    expect(host.lines.size).toBe(1);
    m.unmount();
  });

  test("14.07 at the form: a new price during review is said, and the basket waits for the review again", async () => {
    const host = shop();
    const { m, session } = await customer(host);
    await settle();
    session.approve();
    await act(async () => {
      session.setQuote({
        quoteId: "q-250b",
        quantity: 250,
        unit: "cards",
        total: "€41.50",
        currency: "EUR",
      });
    });
    await settle();
    expect(q(m, '[data-checkout-changed="quote"]')?.textContent).toContain(
      "The price changed",
    );
    expect(q(m, "[data-checkout-quote]")?.textContent).toContain("€41.50");
    // Adding now approves what is shown: the new price.
    await act(async () => {
      fireEvent.click(q(m, "[data-checkout-add]")!);
    });
    await settle();
    expect(host.requests.map((r) => r.quoteId)).toEqual(["q-250b"]);
    m.unmount();
  });
});

describe("the host's Submit", () => {
  test("with a quote to review, Submit opens the form's review, where the basket action is", async () => {
    const host = shop();
    const { m } = await customer(host, <TemplateFormPanel />);
    await settle();
    expect(q(m, "[data-checkout-add]")).toBeNull();
    await act(async () => {
      await m.registries.commands.invoke("paged.host.submit");
    });
    await settle();
    // The review, not a request: the price is reviewed first.
    expect(q(m, "[data-checkout-add]")).not.toBeNull();
    expect(host.requests).toHaveLength(0);
    m.unmount();
  });

  test("without a price, Submit sends the proof at once and the form says what became of it, in no shop's words", async () => {
    const host = shop();
    const { m } = await customer(host, <TemplateFormPanel />, ["quote"]);
    await settle();
    host.reply = "later";
    await act(async () => {
      await m.registries.commands.invoke("paged.host.submit");
    });
    await settle();
    expect(host.requests).toHaveLength(1);
    expect(q(m, "[data-checkout-add]")?.textContent).toBe("Submitting…");
    expect(q(m, "[data-checkout-add]")?.disabled).toBe(true);
    expect(m.root.textContent).not.toMatch(/shop|basket|price/i);
    m.unmount();
  });

  test("a host that takes no submissions: the form ends with Save and Export, not with a basket", async () => {
    const host = shop();
    const { m } = await customer(host, <TemplateFormPanel />, [
      "submit",
      "quote",
    ]);
    await settle();
    await act(async () => {
      fireEvent.click(q(m, "[data-form-finish]")!);
    });
    await settle();
    expect(q(m, "[data-checkout-review]")).toBeNull();
    expect(q(m, "[data-form-ready]")).not.toBeNull();
    expect(q(m, "[data-form-save]")).not.toBeNull();
    m.unmount();
  });
});

describe("what the review shows and offers", () => {
  test("the shop's terms and the download it allows", async () => {
    const host = shop();
    const { m } = await customer(host);
    await settle();
    expect(m.root.textContent).toContain("Review your order");
    expect(q(m, "[data-checkout-terms]")?.textContent).toContain("No returns");
    expect(q(m, "[data-checkout-download]")?.textContent).toBe("Download PDF");
    // Not where the host's permissions withhold the export.
    await act(async () => {
      m.registries.features.deny?.(
        permissionDenials({ export: false }).denials,
      );
    });
    await settle();
    expect(m.registries.commands.offered?.("paged.file.exportPdf")).toBe(false);
    m.unmount();
  });

  test("a host that cannot be asked for a status: Try again, with the same key", async () => {
    const host = shop();
    const { m } = await customer(host, undefined, ["status"]);
    await settle();
    const submit = host.submit;
    host.submit = async (request) => {
      host.requests.push(request);
      throw new Error("offline");
    };
    await act(async () => {
      fireEvent.click(q(m, "[data-checkout-add]")!);
    });
    await settle();
    expect(q(m, "[data-checkout-status]")).toBeNull();
    host.submit = submit;
    await act(async () => {
      fireEvent.click(q(m, "[data-checkout-retry]")!);
    });
    await settle();
    expect(q(m, "[data-checkout-receipt]")).not.toBeNull();
    expect(new Set(host.requests.map((r) => r.idempotencyKey)).size).toBe(1);
    m.unmount();
  });

  test("an emptied required name is not what goes to the shop", async () => {
    const host = shop();
    const { m, session } = await customer(host, <TemplateFormPanel />);
    await settle();
    await act(async () => {
      await session.checkProof();
    });
    const input = m.root.querySelector<HTMLInputElement>(
      '[data-field-input="name"]',
    )!;
    await act(async () => {
      fireEvent.change(input, { target: { value: "" } });
    });
    await act(async () => {
      fireEvent.blur(input);
    });
    await settle();
    await act(async () => {
      await m.registries.commands.invoke("paged.host.submit");
    });
    await settle();
    expect(q(m, "[data-checkout-add]")).toBeNull();
    expect(host.requests).toHaveLength(0);
    m.unmount();
  });
});
