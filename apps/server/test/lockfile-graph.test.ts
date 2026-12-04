import { describe, expect, it } from "vitest";
import { serverGraphSignature } from "./lockfile-graph.js";

// A small lockfile in pnpm's v9 layout: the server reaches `a` and its dependency `c`; only the web app reaches `b`.
const lock = (opts: { c?: string; b?: string; aExtra?: string } = {}) => `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      tool:
        specifier: ^1.0.0
        version: 1.0.0

  apps/server:
    dependencies:
      '@nootion/shared':
        specifier: workspace:*
        version: link:../../packages/shared
      a:
        specifier: ^1.0.0
        version: 1.0.0(peer@1.0.0)

  apps/web:
    dependencies:
      b:
        specifier: ^2.0.0
        version: ${opts.b ?? "2.0.0"}

  packages/shared:
    dependencies:
      d:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  a@1.0.0:
    resolution: {integrity: sha512-aaa}

  b@${opts.b ?? "2.0.0"}:
    resolution: {integrity: sha512-bbb}

  c@${opts.c ?? "3.0.0"}:
    resolution: {integrity: sha512-ccc${opts.c ?? ""}}

  d@1.0.0:
    resolution: {integrity: sha512-ddd}

  tool@1.0.0:
    resolution: {integrity: sha512-ttt}

snapshots:

  a@1.0.0(peer@1.0.0):
    dependencies:
      c: ${opts.c ?? "3.0.0"}
${opts.aExtra ?? ""}
  b@${opts.b ?? "2.0.0"}: {}

  c@${opts.c ?? "3.0.0"}: {}

  d@1.0.0: {}

  tool@1.0.0: {}
`;
const sig = (text: string) => serverGraphSignature(text, ["apps/server", "packages/shared"]);

describe("server dependency graph signature", () => {
  it("ignores packages only the web app or the root tooling reach", () => {
    expect(sig(lock({ b: "2.1.0" }))).toBe(sig(lock()));
  });

  it("changes when a transitive dependency of the server changes", () => {
    expect(sig(lock({ c: "3.1.0" }))).not.toBe(sig(lock()));
  });

  it("changes when a snapshot of a reachable package gains a dependency", () => {
    expect(sig(lock({ aExtra: "      e: 1.0.0" }).replace("  tool@1.0.0: {}\n", "  tool@1.0.0: {}\n\n  e@1.0.0: {}\n"))).not.toBe(sig(lock()));
  });

  it("changes when a direct dependency of the shared package changes", () => {
    expect(sig(lock().replaceAll("d@1.0.0", "d@1.1.0").replace("version: 1.0.0\n\npackages", "version: 1.1.0\n\npackages"))).not.toBe(sig(lock()));
  });

  it("changes when a direct dependency moves to another version that stays reachable another way", () => {
    // Shared's `d` reaches both a@1.0.0 and a@2.0.0 (the second under an alias), so the reachable set is the same either way.
    const both = (serverA: string) => `lockfileVersion: '9.0'

importers:

  apps/server:
    dependencies:
      a:
        specifier: ^1.0.0
        version: ${serverA}

  packages/shared:
    dependencies:
      d:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  a@1.0.0:
    resolution: {integrity: sha512-a1}

  a@2.0.0:
    resolution: {integrity: sha512-a2}

  d@1.0.0:
    resolution: {integrity: sha512-d}

snapshots:

  a@1.0.0: {}

  a@2.0.0: {}

  d@1.0.0:
    dependencies:
      a: 1.0.0
      a-two: a@2.0.0
`;
    expect(sig(both("1.0.0"))).not.toBe(sig(both("2.0.0")));
  });

  it("refuses a reachable package that has no snapshot", () => {
    expect(() => sig(lock().replace("  d@1.0.0: {}\n", ""))).toThrow(/d@1\.0\.0/);
  });

  it("refuses a lockfile that lacks a requested importer", () => {
    expect(() => serverGraphSignature(lock(), ["apps/nope"])).toThrow(/apps\/nope/);
  });
});
