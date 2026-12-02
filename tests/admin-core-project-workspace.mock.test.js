"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const WORKSPACE_SOURCE = fs.readFileSync(
  path.join(__dirname, "../js/admin-core-project-workspace.js"),
  "utf8"
);

class MockElement {
  constructor(id) {
    this.id = id;
    this.textContent = "";
    this.value = "";
    this.href = "";
    this.className = "";
    this.disabled = false;
    this.children = [];
    this.listeners = Object.create(null);
    this._classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => this._classes.add(name)),
      remove: (...names) => names.forEach((name) => this._classes.delete(name)),
      contains: (name) => this._classes.has(name),
      toggle: (name, force) => {
        const shouldAdd = force === undefined ? !this._classes.has(name) : Boolean(force);
        if (shouldAdd) this._classes.add(name);
        else this._classes.delete(name);
        return shouldAdd;
      }
    };
  }

  addEventListener(type, callback) {
    this.listeners[type] = callback;
  }

  querySelector(selector) {
    if (selector === "h2" || selector === "p") {
      if (!this.descendants) this.descendants = Object.create(null);
      if (!this.descendants[selector]) this.descendants[selector] = new MockElement(`${this.id}-${selector}`);
      return this.descendants[selector];
    }
    return null;
  }

  replaceChildren(...children) {
    this.children = [...children];
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }
}

function makeProject(slot, overrides = {}) {
  const id = `00000000-0000-4000-8000-${String(slot).padStart(12, "0")}`;
  return {
    id,
    project_id: id,
    project_code: `CORE-${slot}`,
    name: `Core Project ${slot}`,
    network: "mainnet",
    project_type: "core",
    core_slot: slot,
    status: "active",
    treasury: { id: null, status: "not_configured", verified_liquidity: null },
    staking: {
      approved_term_count: 0,
      published_term_count: 0,
      total_term_count: 0,
      active_stake_count: 0,
      total_stake_count: 0,
      active_staked_pi: 0
    },
    ...overrides
  };
}

function makePayload(role, projects) {
  return {
    authorized: true,
    network: "mainnet",
    scope: role === "super_admin" ? "all_core_projects" : "assigned_core_project",
    projects,
    message: "Workspace loaded"
  };
}

function createHarness(options = {}) {
  const ids = [
    "pageStatus", "deniedPanel", "workspacePanel", "roleValue", "scopeValue",
    "securityState", "mfaValue", "projectPickerWrap", "projectPicker",
    "projectName", "projectMeta", "projectStatus", "coreSlot",
    "verifiedLiquidity", "treasuryStatus", "overviewState", "treasuryState",
    "stakingState", "updatesState", "updatesHint", "openProjectUpdatesLink",
    "withdrawalsState", "auditState", "auditTrailStatus", "auditTrailList", "auditCount",
    "openModerationLink", "refreshButton", "logoutButton"
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, new MockElement(id)]));
  elements.workspacePanel.classList.add("hidden");
  elements.deniedPanel.classList.add("hidden");
  elements.projectPickerWrap.classList.add("hidden");
  elements.openProjectUpdatesLink.classList.add("hidden");
  elements.openModerationLink.classList.add("hidden");

  const rpcCalls = [];
  const workspaceRpcCalls = [];
  const auditRpcCalls = [];
  const navigation = [];
  const authCalls = [];
  const unexpectedDatabaseMethods = [];
  let workspaceRpcIndex = 0;

  const defaultProject = makeProject(options.slot || 1);
  const defaultPayload = makePayload(options.role || "core_admin", [defaultProject]);
  const workspaceResponses = options.workspaceResponses || [
    { data: defaultPayload, error: null }
  ];

  const client = {
    schema(schemaName) {
      assert.equal(schemaName, "albukhr_security");
      return {
        async rpc(functionName, args) {
          rpcCalls.push(functionName);
          if (functionName === "get_core_project_workspace") {
            workspaceRpcCalls.push(functionName);
            const response = workspaceResponses[Math.min(workspaceRpcIndex, workspaceResponses.length - 1)];
            workspaceRpcIndex += 1;
            if (typeof response === "function") return response();
            return response;
          }
          if (functionName === "get_core_project_audit_trail") {
            auditRpcCalls.push(args && args.p_project_id);
            return {
              data: {
                authorized: true,
                network: "mainnet",
                project_id: args.p_project_id,
                events: [],
                message: "Project audit history loaded securely."
              },
              error: null
            };
          }
          throw new Error(`Unexpected RPC: ${functionName}`);
        }
      };
    },
    auth: {
      async getSession() {
        authCalls.push("getSession");
        return { data: { session: { access_token: "test-supabase-session-token" } }, error: null };
      },
      mfa: {
        async getAuthenticatorAssuranceLevel() {
          authCalls.push("getAuthenticatorAssuranceLevel");
          return {
            data: { currentLevel: options.assuranceLevel || "aal2" },
            error: null
          };
        }
      }
    }
  };

  // Any unapproved database persistence call fails loudly in this read-only controller test.
  ["from", "insert", "update", "upsert", "delete", "rpcWrite"].forEach((method) => {
    client[method] = (...args) => {
      unexpectedDatabaseMethods.push({ method, args });
      throw new Error(`Unexpected database method: ${method}`);
    };
  });

  const role = options.role || "core_admin";
  const adminContext = options.adminContext === null ? null : {
    is_admin: options.isAdmin !== false,
    status: options.adminStatus || "active",
    roles: options.roles || [role],
    mfa_required: false
  };
  const adminAuth = {
    async init() { authCalls.push("init"); },
    async requireAdmin() {
      authCalls.push("requireAdmin");
      return adminContext;
    },
    async ensureMfa() {
      authCalls.push("ensureMfa");
      return { verified: options.mfaVerified !== false };
    },
    async signOut() { authCalls.push("signOut"); }
  };

  const document = {
    readyState: "complete",
    getElementById(id) { return elements[id] || null; },
    createElement(tag) { return new MockElement(tag); },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const window = {
    ALBukhrEnvironment: options.environment === false ? null : {
      isKnown: () => options.knownEnvironment !== false,
      isMainnet: () => options.mainnet !== false
    },
    ALBUKHR_SUPABASE: { network: "mainnet", client },
    AlbukhrSupabaseAdminAuth: adminAuth,
    async fetch() {
      authCalls.push("publisherCheck");
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            network: "mainnet",
            data: Array.isArray(options.publisherProjects) ? options.publisherProjects : []
          };
        }
      };
    },
    location: { replace(url) { navigation.push(url); } }
  };
  const sandbox = {
    window,
    document,
    console: { error() {}, warn() {}, log() {} },
    Intl,
    Date,
    URL,
    Promise,
    Number,
    String,
    Boolean,
    Set,
    Array,
    Object,
    Math,
    Error,
    encodeURIComponent,
    setImmediate
  };

  vm.runInNewContext(WORKSPACE_SOURCE, sandbox, {
    filename: "js/admin-core-project-workspace.js",
    timeout: 1000
  });

  return {
    elements,
    rpcCalls,
    workspaceRpcCalls,
    auditRpcCalls,
    navigation,
    authCalls,
    unexpectedDatabaseMethods,
    async settle() {
      for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    }
  };
}

test("Core Admin receives exactly one assigned Mainnet Core Project", async () => {
  const h = createHarness({ role: "core_admin", slot: 4 });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, ["get_core_project_workspace"]);
  assert.equal(h.elements.projectName.textContent, "Core Project 4");
  assert.equal(h.elements.coreSlot.textContent, "4");
  assert.equal(h.elements.scopeValue.textContent, "ASSIGNED PROJECT ONLY");
  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), false);
  assert.equal(h.elements.projectPickerWrap.classList.contains("hidden"), true);
  assert.deepEqual(h.auditRpcCalls, ["00000000-0000-4000-8000-000000000004"]);
  assert.deepEqual(h.unexpectedDatabaseMethods, []);
});

test("Super Admin receives all seven Mainnet Core Projects and a project picker", async () => {
  const projects = Array.from({ length: 7 }, (_, index) => makeProject(index + 1));
  const h = createHarness({
    role: "super_admin",
    workspaceResponses: [{ data: makePayload("super_admin", projects), error: null }]
  });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, ["get_core_project_workspace"]);
  assert.equal(h.elements.scopeValue.textContent, "ALL 7 CORE PROJECTS");
  assert.equal(h.elements.projectPickerWrap.classList.contains("hidden"), false);
  assert.equal(h.elements.projectPicker.children.length, 7);
  assert.equal(h.elements.projectName.textContent, "Core Project 1");
});

test("Super Admin project selection is preserved after a successful refresh", async () => {
  const projects = Array.from({ length: 7 }, (_, index) => makeProject(index + 1));
  const payload = makePayload("super_admin", projects);
  const h = createHarness({
    role: "super_admin",
    workspaceResponses: [
      { data: payload, error: null },
      { data: payload, error: null }
    ]
  });
  await h.settle();

  const selected = projects[3];
  h.elements.projectPicker.value = selected.id;
  h.elements.projectPicker.onchange();
  await h.settle();
  assert.equal(h.elements.projectName.textContent, selected.name);

  await h.elements.refreshButton.listeners.click();
  await h.settle();

  assert.equal(h.elements.projectPicker.value, selected.id);
  assert.equal(h.elements.projectName.textContent, selected.name);
  assert.equal(h.auditRpcCalls.at(-1), selected.id);
  assert.deepEqual(h.workspaceRpcCalls, ["get_core_project_workspace", "get_core_project_workspace"]);
});

test("a selected project removed from the refreshed authorized scope falls back to the first returned project", async () => {
  const original = Array.from({ length: 7 }, (_, index) => makeProject(index + 1));
  const refreshed = [makeProject(1), makeProject(2), makeProject(3), makeProject(4), makeProject(5), makeProject(6), makeProject(7, { id: "00000000-0000-4000-8000-000000000099", project_id: "00000000-0000-4000-8000-000000000099" })];
  const h = createHarness({
    role: "super_admin",
    workspaceResponses: [
      { data: makePayload("super_admin", original), error: null },
      { data: makePayload("super_admin", refreshed), error: null }
    ]
  });
  await h.settle();

  h.elements.projectPicker.value = original[6].id;
  h.elements.projectPicker.onchange();
  await h.settle();
  await h.elements.refreshButton.listeners.click();
  await h.settle();

  assert.equal(h.elements.projectName.textContent, refreshed[0].name);
  assert.equal(h.elements.projectPicker.value, refreshed[0].id);
});

test("staking status distinguishes approved terms from published terms and active stakes", async () => {
  const project = makeProject(2, {
    staking: {
      approved_term_count: 3,
      published_term_count: 0,
      total_term_count: 3,
      active_stake_count: 0,
      total_stake_count: 0,
      active_staked_pi: 0
    }
  });
  const h = createHarness({
    role: "core_admin",
    workspaceResponses: [{ data: makePayload("core_admin", [project]), error: null }]
  });
  await h.settle();

  assert.equal(h.elements.stakingState.textContent, "0 PUBLISHED • 3 APPROVED • 0 ACTIVE STAKES");
  assert.equal(h.elements.stakingState.classList.contains("locked"), true);
});

test("published staking terms are shown distinctly when present", async () => {
  const project = makeProject(2, {
    staking: {
      approved_term_count: 1,
      published_term_count: 2,
      total_term_count: 3,
      active_stake_count: 4,
      total_stake_count: 5,
      active_staked_pi: 25
    }
  });
  const h = createHarness({
    role: "core_admin",
    workspaceResponses: [{ data: makePayload("core_admin", [project]), error: null }]
  });
  await h.settle();

  assert.equal(h.elements.stakingState.textContent, "2 PUBLISHED • 1 APPROVED • 4 ACTIVE STAKES");
  assert.equal(h.elements.stakingState.classList.contains("locked"), false);
});

test("a non-Mainnet environment is denied before any Supabase request", async () => {
  const h = createHarness({ mainnet: false });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, []);
  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
  assert.match(h.elements.pageStatus.textContent, /Mainnet/i);
});

test("an unknown environment is denied before any Supabase request", async () => {
  const h = createHarness({ knownEnvironment: false });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, []);
  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
});

test("a missing admin session redirects to the Admin login page", async () => {
  const h = createHarness({ adminContext: null });
  await h.settle();

  assert.deepEqual(h.navigation, ["admin-login.html"]);
  assert.deepEqual(h.workspaceRpcCalls, []);
});

test("an inactive admin account is denied before the workspace RPC", async () => {
  const h = createHarness({ adminStatus: "suspended" });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, []);
  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
});

test("AAL1 assurance redirects to MFA and does not call the workspace RPC", async () => {
  const h = createHarness({ assuranceLevel: "aal1" });
  await h.settle();

  assert.deepEqual(h.navigation, ["admin-mfa.html"]);
  assert.deepEqual(h.workspaceRpcCalls, []);
});

test("an administrator without Core Admin or Super Admin role is denied", async () => {
  const h = createHarness({ roles: ["finance_admin"] });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, []);
  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
});

test("a Core Admin response containing more than one project is rejected", async () => {
  const h = createHarness({
    role: "core_admin",
    workspaceResponses: [{ data: makePayload("core_admin", [makeProject(1), makeProject(2)]), error: null }]
  });
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, ["get_core_project_workspace"]);
  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
  assert.match(h.elements.pageStatus.textContent, /exactly one/i);
});

test("a Super Admin response with fewer than seven projects is rejected", async () => {
  const h = createHarness({
    role: "super_admin",
    workspaceResponses: [{ data: makePayload("super_admin", [makeProject(1)]), error: null }]
  });
  await h.settle();

  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
  assert.match(h.elements.pageStatus.textContent, /seven-project/i);
});

test("a project returned from Testnet, with a non-Core type, or with an invalid slot is rejected", async (t) => {
  for (const invalidProject of [
    makeProject(1, { network: "testnet" }),
    makeProject(1, { project_type: "external" }),
    makeProject(8, { core_slot: 8 }),
    makeProject(1, { id: "not-a-uuid", project_id: "not-a-uuid" })
  ]) {
    await t.test(JSON.stringify({ network: invalidProject.network, type: invalidProject.project_type, slot: invalidProject.core_slot }), async () => {
      const h = createHarness({
        workspaceResponses: [{ data: makePayload("core_admin", [invalidProject]), error: null }]
      });
      await h.settle();
      assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
      assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
    });
  }
});

test("an RPC authorization denial does not reveal workspace data", async () => {
  const h = createHarness({
    workspaceResponses: [{
      data: { authorized: false, network: "mainnet", projects: [], message: "AAL2 required" },
      error: null
    }]
  });
  await h.settle();

  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
  assert.equal(h.elements.roleValue.textContent, "DENIED");
  assert.equal(h.elements.scopeValue.textContent, "NONE");
});

test("a failed refresh hides previously rendered project data", async () => {
  const h = createHarness({
    workspaceResponses: [
      { data: makePayload("core_admin", [makeProject(3)]), error: null },
      { data: null, error: new Error("simulated refresh failure") }
    ]
  });
  await h.settle();

  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), false);
  assert.equal(typeof h.elements.refreshButton.listeners.click, "function");
  await h.elements.refreshButton.listeners.click();
  await h.settle();

  assert.equal(h.elements.workspacePanel.classList.contains("hidden"), true);
  assert.equal(h.elements.deniedPanel.classList.contains("hidden"), false);
  assert.match(h.elements.pageStatus.textContent, /simulated refresh failure/i);
  assert.deepEqual(h.workspaceRpcCalls, ["get_core_project_workspace", "get_core_project_workspace"]);
});

test("workspace controller performs no direct database or financial writes", async () => {
  const h = createHarness();
  await h.settle();

  assert.deepEqual(h.workspaceRpcCalls, ["get_core_project_workspace"]);
  assert.deepEqual(h.unexpectedDatabaseMethods, []);
  assert.doesNotMatch(WORKSPACE_SOURCE, /\.(?:insert|update|upsert|delete)\s*\(/i);
  assert.doesNotMatch(WORKSPACE_SOURCE, /\b(?:createPayment|sendPayment|withdrawFunds|transferFunds)\s*\(/i);
});
