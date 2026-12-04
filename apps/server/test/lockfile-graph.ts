/**
 * A signature of every external package reachable from the given workspace importers of a pnpm v9 lockfile, with its
 * resolution and its own dependencies. Two lockfiles with the same signature give those importers the same installed
 * packages, whatever else (the web app, root tooling) differs. Reads only the lockfile's regular layout.
 */
type Block = Map<string, string[]>;

function sections(text: string): Map<string, Block> {
  const out = new Map<string, Block>();
  let section: Block | undefined;
  let key: string | undefined;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) {
      section = new Map();
      out.set(line.replace(/:.*$/, ""), section);
      key = undefined;
    } else if (section && /^ {2}\S/.test(line)) {
      key = line
        .trim()
        .replace(/: \{\}$|:$/, "")
        .replace(/^'(.*)'$/, "$1");
      section.set(key, []);
    } else if (section && key && line.trim()) section.get(key)!.push(line);
  }
  return out;
}

/** The `name: version` pairs under the given dependency headings of one entry's lines. */
function dependencyPairs(lines: string[], importer: boolean): [string, string][] {
  const pairs: [string, string][] = [];
  let inDeps = false;
  let name = "";
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    const text = line.trim();
    if (indent === 4) inDeps = /^(dependencies|optionalDependencies|devDependencies):$/.test(text);
    else if (inDeps && importer) {
      if (indent === 6) name = text.replace(/:$/, "").replace(/^'(.*)'$/, "$1");
      else if (indent === 8 && text.startsWith("version: ")) pairs.push([name, text.slice(9)]);
    } else if (inDeps && indent === 6 && text.includes(": ")) {
      const at = text.indexOf(": ");
      pairs.push([text.slice(0, at).replace(/^'(.*)'$/, "$1"), text.slice(at + 2).replace(/^'(.*)'$/, "$1")]);
    }
  }
  return pairs;
}

const snapshotKey = (name: string, version: string) => (/^@?[^@:(]+@/.test(version) ? version : `${name}@${version}`);

export function serverGraphSignature(lockfile: string, importerPaths: string[]): string {
  const parts = sections(lockfile);
  const importers = parts.get("importers") ?? new Map();
  const snapshots = parts.get("snapshots") ?? new Map();
  const packages = parts.get("packages") ?? new Map();
  const queue: string[] = [];
  const direct: string[] = [];
  for (const path of importerPaths) {
    const lines = importers.get(path);
    if (!lines) throw new Error(`Importer ${path} is missing from the lockfile`);
    for (const [name, version] of dependencyPairs(lines, true)) {
      direct.push(`${path} ${name} ${version}`);
      if (!version.startsWith("link:")) queue.push(snapshotKey(name, version));
    }
  }
  const seen = new Map<string, string>();
  while (queue.length) {
    const key = queue.pop()!;
    if (seen.has(key)) continue;
    const lines = snapshots.get(key);
    if (!lines) throw new Error(`Package ${key} is reachable but missing from the lockfile snapshots`);
    const resolution = (packages.get(key.replace(/\(.*$/, "")) ?? []).join("\n");
    seen.set(key, resolution + "\n" + lines.join("\n"));
    for (const [name, version] of dependencyPairs(lines, false)) queue.push(snapshotKey(name, version));
  }
  return (
    direct.sort().join("\n") +
    "\n====\n" +
    [...seen]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => k + "\n" + v)
      .join("\n--\n")
  );
}
