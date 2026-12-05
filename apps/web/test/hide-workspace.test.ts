import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { WorkspaceSummary } from "@nootion/shared";
import { hideWorkspace, keys } from "../src/lib/queries";

const space = (id: string): WorkspaceSummary => ({ id, name: `Synthetic ${id}`, kind: "shared", role: "owner" });

describe("hiding a space while it is deleted", () => {
  it("takes the space and its page tree out of the cache at once", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.workspaces, [space("a"), space("b")]);
    qc.setQueryData(keys.pages("a"), []);
    qc.setQueryData(keys.pages("b"), []);

    hideWorkspace(qc, "a");

    expect(qc.getQueryData<WorkspaceSummary[]>(keys.workspaces)!.map((w) => w.id)).toEqual(["b"]);
    expect(qc.getQueryData(keys.pages("a"))).toBeUndefined();
    expect(qc.getQueryData(keys.pages("b"))).toEqual([]);
  });

  it("puts the space back when the deletion fails", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.workspaces, [space("a"), space("b")]);

    hideWorkspace(qc, "a")();

    expect(qc.getQueryData<WorkspaceSummary[]>(keys.workspaces)!.map((w) => w.id)).toEqual(["a", "b"]);
  });
});
