/**
 * Print the site's address from pyproject.toml (src/origin.ts), for
 * `wrangler deploy` in `just site deploy` and the deploy workflow.
 *
 *   node scripts/site.ts            # https://example.fi
 *   node scripts/site.ts --define   # VAHTI_SITE:"https://example.fi"
 *   node scripts/site.ts --domain   # example.fi
 */
import { SITE_HOST, SITE_ORIGIN } from '../src/origin.ts';

const args = process.argv.slice(2);
console.log(
  args.includes('--define') ? `VAHTI_SITE:${JSON.stringify(SITE_ORIGIN)}` : args.includes('--domain') ? SITE_HOST : SITE_ORIGIN,
);
