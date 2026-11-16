/**
 * Build once, compile the browser code, and serve. `npm run dev` runs this
 * under `node --watch-path`, so any change in src/, static/ or scripts/
 * restarts it and the next page reload shows the change.
 */
import { execFileSync } from 'node:child_process';
import { build } from './build.ts';
import { serve } from './serve.ts';

await build();
execFileSync('npx', ['tsc', '-p', 'tsconfig.client.json'], { stdio: 'inherit' });
serve();
