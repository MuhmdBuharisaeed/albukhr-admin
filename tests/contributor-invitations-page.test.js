"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "admin-contributor-invitations.html"), "utf8");
const js = fs.readFileSync(path.join(root, "js/admin-contributor-invitations.js"), "utf8");
const css = fs.readFileSync(path.join(root, "css/admin-contributor-invitations.css"), "utf8");
const sql = fs.readFileSync(path.join(root, "supabase/MAINNET_CONTRIBUTOR_INVITATION_EMAIL_REGEX_REPAIR.sql"), "utf8");

test("page includes every DOM element used by the controller", () => {
  const usedIds = new Set([...js.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map((match) => match[1]));
  const pageIds = new Set([...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((match) => match[1]));
  const missing = [...usedIds].filter((id) => !pageIds.has(id));
  assert.deepEqual(missing, []);
});

test("page loads the established Mainnet auth and Supabase dependencies", () => {
  for (const asset of [
    "js/core/environment-core.js",
    "js/core/supabase-core.js",
    "js/core/supabase-admin-auth.js",
    "js/admin-contributor-invitations.js"
  ]) assert.ok(html.includes(asset), `Missing ${asset}`);
  assert.ok(html.includes("css/admin-module.css"));
});

test("controller uses create, list and revoke RPCs with Super Admin AAL2 checks", () => {
  for (const rpc of ["create_contributor_invitation", "get_active_contributor_invitations", "revoke_contributor_invitation"]) {
    assert.ok(js.includes(rpc), `Missing RPC ${rpc}`);
  }
  assert.ok(js.includes("ensureMfa"));
  assert.ok(js.includes('currentLevel !== "aal2"'));
  assert.ok(js.includes('roles().includes("super_admin")'));
  assert.ok(js.includes("isMainnet"));
});

test("one-time token links point to Pi Mainnet onboarding and are not persisted", () => {
  assert.ok(js.includes("https://app.albukhr.com/contributor-onboarding.html"));
  assert.ok(js.includes('url.searchParams.set("token", rawToken)'));
  assert.doesNotMatch(js, /localStorage|sessionStorage/);
});

test("page distinguishes pre-applications from direct screened invitations", () => {
  assert.ok(html.includes("admin-contributor-applications.html"));
  assert.ok(html.includes("Direct / previously screened invitations"));
  assert.ok(html.includes("does not send email automatically"));
});

test("SQL repair preserves hashed one-time tokens and valid email regex", () => {
  assert.ok(sql.includes("[.]"));
  assert.ok(sql.includes("gen_random_bytes(32)"));
  assert.ok(sql.includes("digest(v_raw_token,'sha256')"));
  assert.ok(sql.includes("auth.jwt()->>'aal'"));
  assert.ok(sql.includes("is_super_admin(v_user_id)"));
  assert.ok(sql.includes("REVOKE ALL"));
});

test("responsive styles include mobile invitation layout", () => {
  assert.ok(css.includes("@media(max-width:760px)"));
  assert.ok(css.includes("@media(max-width:520px)"));
  assert.ok(css.includes(".invitation-record"));
});
