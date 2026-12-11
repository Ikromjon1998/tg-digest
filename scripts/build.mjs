// Bundles the CLI and MCP server into dist/tg-digest.js (no npm install needed to run it)
// and writes the licenses of every bundled package to dist/THIRD_PARTY_LICENSES.txt.
import { build } from "esbuild";
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));

const result = await build({
  entryPoints: ["src/cli.ts"],
  bundle: true,
  platform: "node",
  target: "node18",
  format: "cjs",
  outfile: "dist/tg-digest.js",
  banner: { js: "#!/usr/bin/env node" },
  define: { __VERSION__: JSON.stringify(pkg.version) },
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});
chmodSync("dist/tg-digest.js", 0o755);

// Collect the packages that ended up in the bundle.
const packages = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//g);
  if (!m) continue;
  const last = m[m.length - 1];
  const name = last.replace(/^node_modules\//, "").replace(/\/$/, "");
  const dir = input.slice(0, input.lastIndexOf(last) + last.length - 1);
  if (!packages.has(name)) packages.set(name, dir);
}

const sections = [];
for (const [name, dir] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
  const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const licenseFile = existsSync(dir) ? readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f)) : undefined;
  const text = licenseFile ? readFileSync(join(dir, licenseFile), "utf8").trim() : `License: ${meta.license ?? "see package"}`;
  sections.push(`${name}@${meta.version} (${meta.license ?? "unknown"})\n${"-".repeat(60)}\n${text}`);
}
writeFileSync(
  "dist/THIRD_PARTY_LICENSES.txt",
  `tg-digest bundles the following packages.\n\n${sections.join("\n\n\n")}\n`,
);

const size = (readFileSync("dist/tg-digest.js").length / 1024 / 1024).toFixed(2);
console.log(`Built dist/tg-digest.js (${size} MB, ${packages.size} bundled packages) v${pkg.version}`);
void dirname;
