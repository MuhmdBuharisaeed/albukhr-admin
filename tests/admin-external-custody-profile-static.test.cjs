const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const html = read('admin-external-custody-profile.html');
const js = read('js/admin-external-custody-profile.js');
const dashboard = read('js/admin-dashboard.js');

// Existing shared Admin assets are deliberately reused, while new assets ship in this package.
assert.match(html, /js\/core\/environment-core\.js/);
assert.match(html, /js\/core\/supabase-core\.js/);
assert.match(html, /js\/core\/supabase-admin-auth\.js/);
assert.ok(fs.existsSync(path.join(root, 'css/admin-external-custody-profile.css')));
assert.ok(fs.existsSync(path.join(root, 'js/admin-external-custody-profile.js')));

// Stable, unique HTML IDs and JavaScript DOM references.
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
assert.equal(ids.length, new Set(ids).size, 'HTML must not contain duplicate IDs');
const literalRefs = [...js.matchAll(/\$\("([A-Za-z][A-Za-z0-9]*)"\)/g)].map((m) => m[1]);
for (const id of new Set(literalRefs)) {
  assert.ok(ids.includes(id), `JavaScript references missing HTML ID: ${id}`);
}

// Authentication and environment are fail-closed and AAL2 is rechecked before every RPC.
assert.match(js, /environment\.isKnown\(\)\s*\|\|\s*!environment\.isMainnet\(\)/);
assert.match(js, /preliminary\.mfa_required !== true/);
assert.match(js, /currentLevel !== "aal2"/);
assert.match(js, /refreshAdminContext\(\)/);
assert.match(js, /roles\.includes\("super_admin"\).*roles\.includes\("approval_admin"\)/);
assert.match(js, /async function rpc\(name, parameters\)[\s\S]*?await requireFreshAal2\(\)/);

// All state changes pass through trusted Mainnet RPCs; no direct table access or client storage.
for (const rpc of [
  'get_external_project_custody_profile_directory',
  'get_external_project_custody_admin_workspace',
  'start_external_project_custody_review',
  'configure_external_project_custody',
  'review_external_project_custody_control',
  'complete_external_project_custody_review'
]) assert.ok(js.includes(rpc), `Missing trusted RPC: ${rpc}`);
assert.doesNotMatch(js, /\.from\s*\(/, 'Profile governance UI must not access tables directly');
assert.doesNotMatch(js, /localStorage|sessionStorage/);
assert.doesNotMatch(js, /service_role|sb_secret_|service[_-]?key/i);
assert.doesNotMatch(js, /fetch\s*\(/, 'No direct API fetch bypass is allowed');

// Start operation requires server-authoritative gate; client only exposes button when allowed.
assert.match(js, /item\.can_start_profile !== true/);
assert.match(js, /currentProject\.can_start_profile !== true/);
assert.match(js, /startBlockers/);
assert.match(js, /start_external_project_custody_review/);
assert.match(js, /workspace\.application\?\.status !== "converted"/);
assert.match(js, /p_asset_code:\s*"PI"/);
assert.match(js, /source_versions_current === true/);

// Completion response is presented as READY/BLOCKED; no local success inference.
assert.match(js, /decision\.status === "ready"/);
assert.match(js, /blocking_reasons/);
assert.match(js, /No wallet or PI movement was performed/);
assert.match(html, /No A2U, payment, payout, withdrawal, liquidity transfer or wallet movement/);

// Dashboard link is visible only to the allowed global-reviewer legacy roles.
assert.match(dashboard, /External Custody Profiles[\s\S]*?\["super_admin","approval_admin"\]/);
assert.match(dashboard, /admin-external-custody-profile\.html/);

console.log('PASS: External Custody Profile static integration checks.');
console.log('NOTE: Static checks do not execute browser DOM or PostgreSQL/PLpgSQL.');
