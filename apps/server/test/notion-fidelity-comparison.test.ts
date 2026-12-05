import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { serverGraphSignature } from "./lockfile-graph.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const baseline = "ee192501bc35b552d07fff756bcb9bdf530d3135";
const git = (args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
/** Owner-approved security patch releases outside the import code paths; both sides of the comparison run them.
 * Exact baseline lockfile text and its replacement: any other dependency difference still fails. */
const reviewedSecurityUpdates: [string, string][] = [
  ["cross-spawn@7.1.0:", "cross-spawn@7.1.2:"], ["cross-spawn: 7.1.0\n", "cross-spawn: 7.1.2\n"],
  ["sha512-/PHUIV1x/hZLpJN8KmyV2aYkT8pll4RjQ59TmhwkL/9B4HdOtlBQ2pos6iB2cfVRzpGHk3HXlRa8sdVYrPjIYw==",
    "sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg=="],
  ["minimatch@11.0.9:", "minimatch@11.0.10:"], ["minimatch: 11.0.9\n", "minimatch: 11.0.10\n"],
  ["sha512-KCFkfyjqerNlSstjlhIGNXIKZGA/6O4V4RlhZ+Dsr621SPPw0mzlypE9D9ZOoPiVefHID+j7/XuMMlqfD/F60Q==",
    "sha512-L3/cjhQ5E6lft0VCp/2mO3Ic74RnutKy3rz7iGwp/6w1hKcO262g2rbfacFyw6eBig5OdI0nu5PpuA0/WQs9Tw=="],
];
const hasBaseline = spawnSync("git", ["cat-file", "-e", baseline + "^{commit}"], { cwd: root }).status === 0;

// CI checks out the full history. Source archives and shallow developer clones may run all
// other tests without this comparison, but CI must never silently skip the immutable baseline.
it.skipIf(!hasBaseline && process.env.CI !== "true")("compares the original importer and candidate on the same synthetic source", () => {
  expect(hasBaseline, "Full Git history is required for the fidelity comparison in CI").toBe(true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nootion-baseline-"));
  try {
    // Reuse exactly the installed external dependency graph of the code under comparison: the same server and shared
    // manifests, and the same packages reachable from them in the lockfile. Other workspaces may change freely.
    const manifests = ["apps/server/package.json", "packages/shared/package.json"];
    expect(git(["diff", "--name-only", baseline, "HEAD", "--", ...manifests]).trim()).toBe("");
    const graph = (lockfile: string) => serverGraphSignature(lockfile, ["apps/server", "packages/shared"]);
    const reviewed = reviewedSecurityUpdates.reduce((lock, [from, to]) => lock.split(from).join(to), git(["show", baseline + ":pnpm-lock.yaml"]));
    expect(graph(git(["show", "HEAD:pnpm-lock.yaml"])) === graph(reviewed), "The packages reachable from the server and shared workspaces differ from the baseline").toBe(true);
    const archive = path.join(dir, "source.tar");
    git(["archive", "--format=tar", "--output=" + archive, baseline, "apps/server", "packages/shared", "tsconfig.base.json", "package.json"]);
    execFileSync("tar", ["-xf", archive, "-C", dir]);
    // Keep workspace code entirely in the extracted baseline. In particular, do not resolve
    // @nootion/shared through the candidate's workspace symlink.
    const modules = path.join(dir, "apps/server/node_modules");
    fs.mkdirSync(modules, { recursive: true });
    const currentModules = path.join(root, "apps/server/node_modules");
    for (const name of fs.readdirSync(currentModules)) {
      if (name.startsWith(".") || name === "@nootion") continue;
      fs.symlinkSync(path.join(currentModules, name), path.join(modules, name), "junction");
    }
    fs.mkdirSync(path.join(modules, "@nootion"));
    fs.symlinkSync(path.join(dir, "packages/shared"), path.join(modules, "@nootion/shared"), "junction");
    fs.symlinkSync(path.join(root, "packages/shared/node_modules"), path.join(dir, "packages/shared/node_modules"), "junction");
    // Only synthetic fixture/probe code is common. The baseline app, helpers, shared runtime
    // and SQL migrations are taken unchanged from the pinned Git object.
    for (const name of ["notion-fake.ts", "notion-view-fixture.ts", "notion-fidelity-probe.ts"]) {
      fs.copyFileSync(path.join(root, "apps/server/test", name), path.join(dir, "apps/server/test", name));
    }
    const run = (checkout: string) => {
      const result = spawnSync(process.execPath, ["--import", "tsx", "test/notion-fidelity-probe.ts"], {
        cwd: path.join(checkout, "apps/server"), encoding: "utf8", timeout: 40_000,
        env: { ...process.env, NODE_ENV: "test" },
      });
      expect(result.status, result.error?.message ?? result.stderr + result.stdout).toBe(0);
      const line = result.stdout.split("\n").find(l => l.startsWith("NOTION_FIDELITY "));
      expect(line, result.stdout).toBeDefined();
      return JSON.parse(line!.slice("NOTION_FIDELITY ".length));
    };
    const original = run(dir);
    const candidate = run(root);
    expect(original.versions).toEqual(["2022-06-28"]);
    expect(candidate.versions).toEqual(["2026-03-11"]);
    expect(original.sourceDatabases).toBe(1);
    expect(candidate.sourceDatabases).toBe(1);
    expect(candidate.duplicateLinkedDatabases).toBe(0);
    expect(original.rows).toHaveLength(5);
    expect(candidate.rows).toEqual(original.rows);
    expect(candidate.structure).toEqual(original.structure);
    expect(candidate.schemas).toEqual(original.schemas);
    expect(candidate.values).toEqual(original.values);
    expect(candidate.fileEvidence).toEqual(original.fileEvidence);
    // A real linked block is the intended addition; callouts, mention labels/marks/destinations
    // and all other existing native node types must remain stable.
    expect(candidate.contentEvidence.map(({ blocks: _blocks, ...entry }: Record<string, unknown>) => entry))
      .toEqual(original.contentEvidence.map(({ blocks: _blocks, ...entry }: Record<string, unknown>) => entry));
    const priorHome = original.contentEvidence.find((entry: { page: string }) => entry.page === "Home");
    const nextHome = candidate.contentEvidence.find((entry: { page: string }) => entry.page === "Home");
    expect(nextHome.blocks).toEqual({ ...priorHome.blocks, databaseBlock: priorHome.blocks.databaseBlock + 1 });
    expect(candidate.contentEvidence.filter((entry: { page: string }) => entry.page !== "Home"))
      .toEqual(original.contentEvidence.filter((entry: { page: string }) => entry.page !== "Home"));
    expect(candidate.fileEvidence.some((entry: { name: string }) => entry.name === "fixture.png")).toBe(true);
    expect(candidate.fileEvidence.some((entry: { name: string }) => entry.name === "external.png")).toBe(false);
    expect(original.ordinary).toHaveLength(1);
    expect(original.linked).toEqual([]);
    expect(candidate.ordinary).toEqual([
      { name: "Imported data (local table)", type: "table" },
      { name: "Scored tasks", type: "table" },
      { name: "Mixed ordinary table", type: "table" },
    ]);
    expect(candidate.linked).toEqual([
      { name: "Mixed conditions", type: "gallery" },
      { name: "Schedule", type: "calendar" },
      { name: "Mixed linked table", type: "table" },
    ]);
    console.log("NOTION_FIDELITY_COMPARISON " + JSON.stringify({ baseline, original, candidate }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 100_000);
