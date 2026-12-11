import { HELP, REQUIRED } from './_env.js';

// Runs before every integration test file. A missing target FAILS the run loudly: an integration suite that
// silently skips (and so "passes") when nothing is configured would be worse than no suite.
const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length) throw new Error(`Integration tests are not configured: missing ${missing.join(', ')}.\n${HELP}`);
