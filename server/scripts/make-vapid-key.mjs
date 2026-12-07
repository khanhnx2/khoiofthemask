// Make the key that signs family room notifications (VAPID, P-256) and store it without printing it.
//   node scripts/make-vapid-key.mjs         → saves it as the Worker secret VAPID_JWK (wrangler secret put)
//   node scripts/make-vapid-key.mjs --dev   → writes it into .dev.vars for `wrangler dev`
// A new key means every device has to turn notifications on again (the game does that by itself
// on the next login when notifications were on).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', privateKey);
const jwk = JSON.stringify({ kty, crv, x, y, d });

if (process.argv.includes('--dev')) {
    const file = join(dirname(fileURLToPath(import.meta.url)), '..', '.dev.vars');
    const kept = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('VAPID_JWK=')) : [];
    writeFileSync(file, [...kept, `VAPID_JWK='${jwk}'`, ''].join('\n'));
    console.log('VAPID_JWK written to .dev.vars');
} else {
    const res = spawnSync('npx', ['wrangler', 'secret', 'put', 'VAPID_JWK'], { input: jwk, stdio: ['pipe', 'inherit', 'inherit'], shell: true });
    process.exit(res.status ?? 1);
}
