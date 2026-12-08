import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
let cached: { key: string; at: number; version: string } | undefined;

/** Invalidate preview evidence when a development renderer or its styles change.
 * Deployments use their immutable build identity. Missing identity disables reuse.
 */
export function mcpRendererVersion(): string | null {
  const build = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.FIVEHIVE_BUILD_ID;
  if (process.env.NODE_ENV !== "development" && build) return build;
  const key = `${process.cwd()}|${process.env.NODE_ENV}`;
  // Production without a supplied build ID computes one once per process.
  // Development polling shares a short-lived fingerprint, rather than walking
  // the renderer tree on every capabilities request.
  if (cached?.key === key && (process.env.NODE_ENV !== "development" || Date.now() - cached.at < 1000))
    return cached.version;
  try {
    const hash = createHash("sha256");
    const walk = (path: string) => {
      for (const item of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const child = join(path, item.name);
        if (item.isDirectory()) walk(child);
        else { hash.update(child); hash.update(readFileSync(child)); }
      }
    };
    for (const directory of ["src/components/article-creator", "src/styles", "src/components/admin", "src/lib/mcp-contract", "src/app/admin/content-preview"])
      walk(join(process.cwd(), directory));
    for (const file of ["src/lib/contentMath.ts", "src/lib/mcpQuality.ts", "src/lib/mcpRenderDiagnostics.ts", "src/lib/katexConfig.ts", "src/types/questions.ts", "node_modules/katex/package.json", "package-lock.json"])
      hash.update(readFileSync(join(process.cwd(), file)));
    const version = hash.digest("hex");
    cached = { key, at: Date.now(), version };
    return version;
  } catch { return null; }
}
