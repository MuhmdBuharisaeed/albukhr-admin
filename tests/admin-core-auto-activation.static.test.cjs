const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const controllerPath = path.join(__dirname, "..", "js", "admin-core-auto-activation.js");
const controller = fs.readFileSync(controllerPath, "utf8");

test("Admin sidecar uses the established Mainnet Supabase Core only", () => {
  assert.match(controller, /ALBUKHR_SUPABASE/);
  assert.match(controller, /env\.isMainnet\(\)/);
  assert.match(controller, /schema\(SCHEMA\)\.rpc/);
  assert.match(controller, /MAINNET = "mainnet"/);
});

test("Super Admin-only pre-liquidity evaluation calls the existing evaluator", () => {
  assert.match(controller, /RPC_PRE_LIQUIDITY_EVALUATE = "evaluate_core_project_readiness_snapshot"/);
  assert.match(controller, /if \(isSuperAdmin\(\)\)/);
  assert.match(controller, /p_project_id: projectId/);
  assert.match(controller, /does NOT activate the project, move Pi, settle liquidity/);
});

test("Super Admin holds are server controlled and clearly labelled activation-only", () => {
  assert.match(controller, /RPC_HOLD = "record_core_project_activation_hold_v1"/);
  assert.match(controller, /p_project_id: globalScope \? null : projectId/);
  assert.match(controller, /p_hold: hold/);
  assert.match(controller, /This control affects activation only/);
});

test("protected Hauwal Slot 7 is not given new per-project automatic controls", () => {
  assert.match(controller, /HAUWAL-6552/);
  assert.match(controller, /isReservedHauwal/);
});


test("protected Hauwal card is left entirely untouched by the new sidecar", () => {
  assert.match(controller, /const processedCards = new WeakSet\(\)/);
  assert.match(controller, /if \(isReservedHauwal\) \{[\s\S]*?processedCards\.add\(card\);[\s\S]*?return;/);
  assert.match(controller, /no new status RPC, disabled-state change, hold, panel or evaluator UI/i);
  assert.match(controller, /if \(isReservedHauwal\) \{[\s\S]*?return;/);
});

test("Admin page sidecar performs no direct Supabase table writes", () => {
  assert.doesNotMatch(controller, /(?:client|supabase)\.from\(/);
  assert.doesNotMatch(controller, /\.insert\(/);
  assert.doesNotMatch(controller, /\.update\(/);
  assert.doesNotMatch(controller, /client\.from\(['\"]projects['\"]\)/);
});

test("manual activation is not replaced by the sidecar", () => {
  assert.doesNotMatch(controller, /RPC_ACTIVATE\s*=/);
  assert.match(controller, /get_core_project_activation_readiness_status_v1/);
  assert.match(controller, /activateButton\.disabled = !allowed/);
});


test("sidecar uses the exact environment-core global exported by the existing lifecycle page", () => {
  assert.match(controller, /window\.AlbukhrEnvironment/);
  assert.doesNotMatch(controller, /window\.ALBukhrEnvironment/);
});

test("global activation hold is clearly limited to managed Core Slots 1-6", () => {
  assert.match(controller, /all managed Mainnet Core Projects \(Slots 1–6\)/);
  assert.match(controller, /HAUWAL Slot 7 remains outside this control/);
});
