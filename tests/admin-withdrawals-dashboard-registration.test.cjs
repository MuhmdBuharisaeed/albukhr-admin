const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const dashboardHtml = fs.readFileSync(path.join(root, "admin-dashboard.html"), "utf8");
const dashboardJs = fs.readFileSync(path.join(root, "js/admin-dashboard.js"), "utf8");
const withdrawalsHtml = fs.readFileSync(path.join(root, "admin-withdrawals.html"), "utf8");
const withdrawalsJs = fs.readFileSync(path.join(root, "js/admin-withdrawals.js"), "utf8");
const css = fs.readFileSync(path.join(root, "css/admin-withdrawals.css"), "utf8");

new vm.Script(dashboardJs, { filename: "js/admin-dashboard.js" });
new vm.Script(withdrawalsJs, { filename: "js/admin-withdrawals.js" });

const moduleEntries = [...dashboardJs.matchAll(/\{\s*id:\s*"withdrawals"[\s\S]*?\}/g)];
assert.equal(moduleEntries.length, 1, "Dashboard must register exactly one Withdrawal Review module.");
assert.match(moduleEntries[0][0], /category:\s*"finance"/);
assert.match(moduleEntries[0][0], /title:\s*"Withdrawal Review"/);
assert.match(moduleEntries[0][0], /href:\s*"admin-withdrawals\.html"/);
assert.match(moduleEntries[0][0], /roles:\s*\["super_admin",\s*"finance_admin",\s*"approval_admin"\]/);
assert.match(moduleEntries[0][0], /A2U reconciliation is restricted to Super Admin and Finance Admin/i);

assert.match(dashboardHtml, /js\/admin-dashboard\.js\?v=20261206-withdrawals-module-v1/);
assert.match(withdrawalsHtml, /css\/admin-withdrawals\.css\?v=20261206-withdrawals-css-v2/);
assert.match(withdrawalsJs, /roles\.includes\("super_admin"\)\s*\|\|\s*roles\.includes\("finance_admin"\)\s*\|\|\s*roles\.includes\("approval_admin"\)/);
assert.match(withdrawalsJs, /canFinanceReconcile\s*=\s*roles\.includes\("super_admin"\)\s*\|\|\s*roles\.includes\("finance_admin"\)/);

// CSS accessibility and compact-screen protections added without changing page behavior.
assert.match(css, /:focus-visible/);
assert.match(css, /prefers-reduced-motion/);
assert.match(css, /max-width:\s*700px/);
assert.match(css, /max-width:\s*420px/);
assert.match(css, /overflow-wrap:\s*anywhere/);

// The page remains Mainnet-only and has no manual payout or Mark-as-Paid route.
assert.match(withdrawalsJs, /isMainnet\(\)/);
assert.doesNotMatch(withdrawalsJs, /mark_withdrawal_paid|data-paid|function\s+markPaid/i);
assert.doesNotMatch(withdrawalsHtml, /<button[^>]*>\s*Mark as Paid\s*<\/button>/i);

console.log("PASS: Withdrawal Review appears once in the Finance category with page-aligned roles.");
console.log("PASS: Reconciliation remains restricted to Super Admin and Finance Admin.");
console.log("PASS: Cache-busted assets and responsive/accessibility CSS are present.");
console.log("NOTE: Static checks do not replace an authenticated browser check in the live Admin environment.");
