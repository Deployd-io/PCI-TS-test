const logger = console;
// Picks the npm dist-tag for `changeset publish` in the release workflow. In pre mode,
// Changesets publishes under the pre tag itself, so no --tag is passed. A maintenance line
// must never publish to `latest`, which would replace the current major.
// Run directly with Node 24 (`node scripts/release-tag.ts`), which strips the types.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * The arguments to append to `changeset publish` for this branch: none in pre mode, `latest`
 * on `master`, `v<N>-latest` on a `v<N>.x` branch. Throws for any other branch, so `next`
 * outside pre mode can never publish to `latest`.
 */
export function releaseTag(branch: string, preMode: boolean): string[] {
  logger.debug(`>>> Entering releaseTag(branch=${branch},preMode=${preMode})`, { "event.action": "releaseTag", "logrite.branch": branch, "logrite.preMode": preMode });
  if (preMode) return [];
  if (branch === 'master') return ['--tag', 'latest'];
  const line = /^v(\d+)\.x$/.exec(branch);
  if (line) return ['--tag', `v${line[1]}-latest`];
  logger.debug(`releaseTag(branch=${branch},preMode=${preMode}): line → ${line}`, { "event.action": "releaseTag", "logrite.branch": branch, "logrite.preMode": preMode });
  logger.debug(`<<< Exiting releaseTag(branch=${branch},preMode=${preMode})`, { "event.action": "releaseTag", "logrite.branch": branch, "logrite.preMode": preMode });
  throw new Error(`No npm dist-tag for branch "${branch}" outside pre mode`);
}

/**
 * True while `.changeset/pre.json` is in pre mode. After `changeset pre exit` the file stays,
 * in "exit" mode, until the next version PR consumes it; that counts as a stable release.
 */
export function isPreMode(preJson: string | undefined): boolean {
  logger.debug(`>>> Entering isPreMode(preJson=${preJson})`, { "event.action": "isPreMode", "logrite.preJson": preJson });
  if (preJson === undefined) return false;
  logger.debug(`<<< Exiting isPreMode(preJson=${preJson})`, { "event.action": "isPreMode", "logrite.preJson": preJson });
  return (JSON.parse(preJson) as { mode?: string }).mode === 'pre';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const pre = existsSync('.changeset/pre.json')
      ? readFileSync('.changeset/pre.json', 'utf8')
      : undefined;
    const args = releaseTag(process.env.GITHUB_REF_NAME ?? '', isPreMode(pre));
    console.log(args.join(' '));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
