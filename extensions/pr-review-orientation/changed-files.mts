/**
 * One shared notion of which changed files carry review signal. The analysis prompt uses it to decide what the
 * model reads and in what order the patch budget is spent; the review queue uses it to show a generated output
 * next to the source it was built from.
 *
 * - `source`: hand-written changes; these get the patch budget first.
 * - `generated-output`: a file derived from another file changed in the same pull request (compiled `.mjs` from
 *   `.mts`, `package-lock.json` from `package.json`, `.pb.go` from `.proto`, ...). Its source shows the intent, so
 *   the output is skipped for analysis and paired with the source in the queue.
 * - `supporting`: generated, vendored, lock, or recorded test data whose source is not in the pull request. It is
 *   still analyzed, but only with the budget the source files leave over.
 */
export type ChangedFileRole = "source" | "generated-output" | "supporting";

export interface ChangedFileClassification {
    readonly path: string;
    readonly role: ChangedFileRole;
    /** For `generated-output` files, the changed file it was ultimately built from. */
    readonly sourcePath?: string;
}

interface DerivedOutputRule {
    readonly outputSuffix: string;
    readonly sourceSuffixes: readonly string[];
    /** True when the suffix alone marks a file as generated, even without its source in the pull request. */
    readonly alwaysGenerated: boolean;
}

const derivedOutputRules: readonly DerivedOutputRule[] = [
    { outputSuffix: ".d.mts", sourceSuffixes: [".mts"], alwaysGenerated: false },
    { outputSuffix: ".d.cts", sourceSuffixes: [".cts"], alwaysGenerated: false },
    { outputSuffix: ".d.ts", sourceSuffixes: [".ts", ".tsx"], alwaysGenerated: false },
    { outputSuffix: ".mjs", sourceSuffixes: [".mts"], alwaysGenerated: false },
    { outputSuffix: ".cjs", sourceSuffixes: [".cts"], alwaysGenerated: false },
    { outputSuffix: ".js", sourceSuffixes: [".ts", ".tsx", ".coffee"], alwaysGenerated: false },
    { outputSuffix: ".jsx", sourceSuffixes: [".tsx"], alwaysGenerated: false },
    { outputSuffix: ".css", sourceSuffixes: [".scss", ".sass", ".less", ".styl"], alwaysGenerated: false },
    { outputSuffix: "_grpc.pb.go", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: ".pb.go", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: ".pb.h", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: ".pb.cc", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: "_pb2_grpc.py", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: "_pb2.py", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: "_pb2.pyi", sourceSuffixes: [".proto"], alwaysGenerated: true },
    { outputSuffix: ".g.dart", sourceSuffixes: [".dart"], alwaysGenerated: true },
    { outputSuffix: ".freezed.dart", sourceSuffixes: [".dart"], alwaysGenerated: true },
    { outputSuffix: ".Designer.cs", sourceSuffixes: [".resx"], alwaysGenerated: true },
];

const lockfileManifests: Readonly<Record<string, readonly string[]>> = {
    "package-lock.json": ["package.json"],
    "npm-shrinkwrap.json": ["package.json"],
    "yarn.lock": ["package.json"],
    "pnpm-lock.yaml": ["package.json"],
    "bun.lock": ["package.json"],
    "bun.lockb": ["package.json"],
    "Cargo.lock": ["Cargo.toml"],
    "go.sum": ["go.mod"],
    "poetry.lock": ["pyproject.toml"],
    "uv.lock": ["pyproject.toml"],
    "pdm.lock": ["pyproject.toml"],
    "Pipfile.lock": ["Pipfile"],
    "Gemfile.lock": ["Gemfile"],
    "composer.lock": ["composer.json"],
    "flake.lock": ["flake.nix"],
    "Package.resolved": ["Package.swift"],
    "mix.lock": ["mix.exs"],
    "pubspec.lock": ["pubspec.yaml"],
};

const supportingDirectories = new Set([
    "node_modules",
    "vendor",
    "third_party",
    "dist",
    "__generated__",
    "__snapshots__",
    "fixtures",
    "testdata",
]);

const supportingFilePattern = /(?:\.min\.(?:js|mjs|css)|\.map|\.snap)$|[._-]generated\.|^zz_generated\./i;

function splitPath(path: string): { readonly directory: string; readonly name: string } {
    const slash = path.lastIndexOf("/");
    return slash < 0
        ? { directory: "", name: path }
        : { directory: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

function directSourceFor(path: string, changedPaths: ReadonlySet<string>): string | undefined {
    for (const rule of derivedOutputRules) {
        if (!path.endsWith(rule.outputSuffix)) continue;
        const stem = path.slice(0, -rule.outputSuffix.length);
        if (stem.length === 0 || stem.endsWith("/")) continue;
        const source = rule.sourceSuffixes.map((suffix) => `${stem}${suffix}`).find((candidate) =>
            candidate !== path && changedPaths.has(candidate));
        if (source) return source;
    }

    const { directory, name } = splitPath(path);
    const manifest = lockfileManifests[name]?.map((manifestName) => `${directory}${manifestName}`)
        .find((candidate) => changedPaths.has(candidate));
    if (manifest) return manifest;

    if (path.endsWith(".map")) {
        const mappedFile = path.slice(0, -".map".length);
        if (changedPaths.has(mappedFile)) return mappedFile;
    }
    return undefined;
}

function isSupportingFile(path: string): boolean {
    const { name } = splitPath(path);
    if (Object.hasOwn(lockfileManifests, name)) return true;
    if (supportingFilePattern.test(name)) return true;
    if (derivedOutputRules.some((rule) => rule.alwaysGenerated && name.endsWith(rule.outputSuffix))) return true;
    return path.split("/").slice(0, -1).some((segment) => supportingDirectories.has(segment));
}

/** Classifies every changed path, keeping input order. */
export function classifyChangedFiles(paths: readonly string[]): ChangedFileClassification[] {
    const changedPaths = new Set(paths);
    const sourceOf = (path: string): string | undefined => {
        let current = path;
        const visited = new Set([path]);
        for (let next = directSourceFor(current, changedPaths); next; next = directSourceFor(current, changedPaths)) {
            if (visited.has(next)) break;
            visited.add(next);
            current = next;
        }
        return current === path ? undefined : current;
    };

    return paths.map((path) => {
        const sourcePath = sourceOf(path);
        if (sourcePath) return { path, role: "generated-output", sourcePath };
        return { path, role: isSupportingFile(path) ? "supporting" : "source" };
    });
}
