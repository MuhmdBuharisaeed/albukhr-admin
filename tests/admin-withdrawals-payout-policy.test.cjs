const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "admin-withdrawals.html"), "utf8");
const js = fs.readFileSync(path.join(root, "js/admin-withdrawals.js"), "utf8");

// The full browser controller must parse before checking its UI contract.
new vm.Script(js, { filename: "admin-withdrawals.js" });

assert.match(html, /js\/core\/environment-core\.js/);
assert.match(html, /js\/core\/supabase-core\.js/);
assert.match(html, /js\/core\/supabase-admin-auth\.js/);
assert.match(js, /isMainnet\(\)/);
assert.match(js, /schema\("albukhr_security"\)\.rpc/);
assert.match(js, /get_withdrawal_review_queue/);
assert.match(js, /get_a2u_reconciliation_queue/);
assert.match(js, /data-approve/);
assert.match(js, /data-reject/);
assert.match(js, /A2U payouts are disabled/i);
assert.match(html, /Mainnet A2U payouts are disabled/i);

// The browser must not present or invoke manual settlement functionality.
assert.doesNotMatch(js, /mark_withdrawal_paid|data-paid|function\s+markPaid/i);
assert.doesNotMatch(js, /<button[^>]*>\s*Mark as Paid\s*<\/button>/i);
assert.doesNotMatch(html, /<button[^>]*>\s*Mark as Paid\s*<\/button>/i);

// The reconciliation screen remains read-only and does not release payments.
assert.match(js, /NO PAYOUT ACTIONS HERE/);
assert.match(html, /Read-only safety worklist/i);
assert.match(html, /does not create, submit, complete, reverse, confirm or release Pi payments/i);

const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
const referencedIds = [...js.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map((match) => match[1]);
for (const id of new Set(referencedIds)) {
  assert.ok(htmlIds.has(id), `Admin withdrawal page is missing #${id}`);
}

console.log("PASS: Withdrawal Admin Mainnet and payout-policy static checks.");
console.log("NOTE: This test does not run an authenticated browser session or perform a live withdrawal operation.");
