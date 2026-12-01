/**
 * Vahti's release number, shown in the footer of every page.
 *
 * The one place it is written is `version` in the repository's
 * pyproject.toml; bump it there (`just version 0.3.0` or `uv version
 * --bump minor`) and nothing else. The build, the tests and the local
 * server read it from that file. The Worker cannot read files, so
 * `wrangler deploy` is given it as the constant VAHTI_VERSION (`just site
 * deploy` and the deploy workflow pass `--define`, see scripts/version.ts).
 */

/** Set by `wrangler deploy --define VAHTI_VERSION:'"0.2.0"'`; absent under Node. */
declare const VAHTI_VERSION: string | undefined;

/** The `version = "…"` line of the [project] table. */
export function parseVersion(pyproject: string): string {
  const project = /^\[project\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(pyproject)?.[1] ?? '';
  const version = /^version\s*=\s*"([^"]+)"/m.exec(project)?.[1];
  if (!version) throw new Error('pyproject.toml has no [project] version');
  return version;
}

function readVersion(): string {
  if (typeof VAHTI_VERSION === 'string') return VAHTI_VERSION;
  // process.getBuiltinModule rather than an import, so the Worker bundle
  // never pulls in node:fs (it takes the branch above).
  if (typeof process === 'undefined') return '';
  const fs = process.getBuiltinModule('node:fs');
  return parseVersion(fs.readFileSync(new URL('../../pyproject.toml', import.meta.url), 'utf8'));
}

export const VERSION = readVersion();
