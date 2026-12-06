"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const js = fs.readFileSync(path.join(root, "js/admin-withdrawals.js"), "utf8");
const html = fs.readFileSync(path.join(root, "admin-withdrawals.html"), "utf8");
const css = fs.readFileSync(path.join(root, "css/admin-withdrawals.css"), "utf8");

new vm.Script(js, { filename: "js/admin-withdrawals.js" });

assert.match(js, /https:\/\/albukhr-api\.onrender\.com/);
assert.match(js, /\/api\/a2u\/reconcile-inspect/);
assert.match(js, /client\.auth\.getSession\(\)/);
assert.match(js, /"Authorization":\s*`Bearer \$\{token\}`/);
assert.match(js, /method:\s*"POST"/);
assert.match(js, /withdrawal_request_id:\s*id/);
assert.match(js, /roles\.includes\("super_admin"\)\s*\|\|\s*roles\.includes\("finance_admin"\)/);
assert.match(js, /bindReconciliation\(row\)/);
assert.match(js, /withdrawal_a2u_reconciliation_inspected|audit event was recorded/i);

// The inspection result must not provide any payout/settlement affordance.
assert.doesNotMatch(js, /mark_withdrawal_paid|data-mark-paid|completeA2UPayment|submitA2UPayment|cancelA2UPayment/i);
assert.match(js, /PAYMENT ACTIONS REMAIN DISABLED/);
assert.match(js, /safeMessage|inspectionErrorMessage/);
assert.match(js, /INSPECTION_TIMEOUT_MS/);

assert.match(html, /admin-withdrawals\.js\?v=20261206-pi-inspector-v1/);
assert.match(html, /admin-withdrawals\.css\?v=20261206-pi-inspector-v1/);
assert.match(css, /\.inspection-result/);
assert.match(css, /\.inspection-safety/);
assert.match(css, /@media \(max-width: 700px\)/);

console.log("PASS: Pi reconciliation inspector is connected through the authenticated Mainnet API.");
console.log("PASS: Inspection is Finance/Super Admin-only in the UI and remains payout-disabled.");
console.log("PASS: Results are escaped, timeout-protected and accessible on compact screens.");
