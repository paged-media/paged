// The data door's `placements` (editor ADR 291's field markers): the door
// adds each binding's sync state. Which page item carries a binding is the
// engine's answer (`paged-data-session/tests/labels.rs`).

import { describe, expect, it } from "bun:test";

import { createDataDoor, type DataDoorDeps } from "../src/data-door";

describe("placements [editor-shell.data-panel]", () => {
  it("the door answers each placement with its binding's sync state", async () => {
    const status: Record<string, string | null> = {
      a: "linked",
      b: "stale",
      c: null,
    };
    const deps = {
      placements: async () => [
        { binding: "a", address: "rectangle:u1" },
        { binding: "b", address: "textFrame:u2" },
        { binding: "c", address: "oval:u3" },
      ],
      syncStatusOf: (id: string) => status[id] ?? null,
    } as unknown as DataDoorDeps;
    const door = createDataDoor(deps);
    expect(await door.service.placements!()).toEqual([
      { binding: "a", address: "rectangle:u1", status: "linked" },
      { binding: "b", address: "textFrame:u2", status: "stale" },
      { binding: "c", address: "oval:u3", status: "unresolved" },
    ]);
  });
});
