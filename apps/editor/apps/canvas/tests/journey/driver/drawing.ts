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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// A drawing in the application of its own, as a person meets it: the
// artboards as the engine holds them, and the hands on the canvas. Points are
// the canvas's, where the first artboard begins at 0, 0.

import { artboardNameOf } from "@paged-media/helpers";
import { expect, type Locator } from "@playwright/test";

import { SoloWindow } from "./solo-window";

export interface Board {
  name: string | null;
  size: [number, number];
  at: [number, number];
}

interface PageRow {
  selfId: string;
  sizePt: [number, number];
  canvasOriginPt: [number, number] | null;
  pluginMetadata?: { key: string; value: string }[];
}

interface Canvas {
  __canvas: {
    client: { collection(name: string): Promise<PageRow[]> };
  };
}

export class Drawing extends SoloWindow {
  /** "Poster, 1 of 3" at the foot of the window. */
  readonly foot = () => this.page.locator("[data-bar-readout=artboard]");
  readonly zoom = () => this.page.locator("[data-drawing-status=zoom]");
  /** Where one is, in the row above the canvas. */
  readonly crumb = () => this.page.locator('[data-dl-crumb="page"]');
  readonly newForm = () => this.page.getByTestId("kind-new-dialog");
  readonly exportForm = () => this.page.locator("[data-export-artboards]");
  readonly boardRows = () =>
    this.page.locator("[data-artboard-list] [data-list-row]");
  /** The line under the artboard at that place in the order. */
  readonly caption = (board: number) =>
    this.page.locator(`[data-page-caption="${board}"]`);
  /** The objects of that name in the Layers panel. */
  readonly objects = (name: string): Locator =>
    this.page.getByRole("treeitem", { name: new RegExp(`^${name}`) });

  async open(): Promise<void> {
    await this.page.goto("/?solo=paged.draw");
    await expect(this.zoom()).toHaveText(/\d+%/, { timeout: 60_000 });
    await this.still();
  }

  /** The artboards in their order. */
  async boards(): Promise<Board[]> {
    const pages = await this.page.evaluate(() =>
      (globalThis as unknown as Canvas).__canvas.client.collection("pages"),
    );
    return pages.map((p) => ({
      name: artboardNameOf(p),
      size: p.sizePt.map(Math.round) as Board["size"],
      at: (p.canvasOriginPt ?? [NaN, NaN]).map(Math.round) as Board["at"],
    }));
  }

  /** The names of the artboards in their order. */
  async order(): Promise<(string | null)[]> {
    return (await this.boards()).map((b) => b.name);
  }

  /** New, with these answers. */
  async make(answers: {
    width: string;
    height: string;
    boards?: string;
    units?: string;
  }): Promise<void> {
    await this.menu("File", /^New drawing/);
    const form = this.newForm();
    if (answers.units)
      await form.getByLabel("Units").selectOption({ label: answers.units });
    await form.getByLabel("Width").fill(answers.width);
    await form.getByLabel("Height").fill(answers.height);
    if (answers.boards) await form.getByLabel("Artboards").fill(answers.boards);
    await form.getByRole("button", { name: "Create" }).click();
    await expect(form).toHaveCount(0);
    await this.still();
  }

  async fitAll(): Promise<void> {
    await this.menu("View", /^Fit all artboards/);
    await this.still();
  }

  /** Choose an artboard by its place in the order, in the panel. */
  async pick(board: number): Promise<void> {
    await this.page.getByRole("tab", { name: "Artboards" }).click();
    await this.boardRows().nth(board).click();
    await this.still();
  }

  async nameBoard(board: number, name: string): Promise<void> {
    await this.pick(board);
    const field = this.page.locator("[data-artboard-name]");
    await field.fill(name);
    await field.press("Enter");
    await expect(this.boardRows().nth(board)).toContainText(name);
  }
}
