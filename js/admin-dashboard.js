(function (window, document) {
  "use strict";

  const A = () => window.AlbukhrSupabaseAdminAuth;
  const $ = (id) => document.getElementById(id);
  let currentAdmin = null;
  let currentMfa = null;
  let renderedModules = [];

  const ROLE_META = Object.freeze({
    super_admin: {
      title: "Super Admin",
      scope: "Platform-wide",
      boundary: "Full ALBUKHR governance oversight and control of Admin appointments. Protected from generic invitation and self-promotion.",
      state: "active"
    },
    registry_admin: {
      title: "Registry Admin",
      scope: "Global Mainnet",
      boundary: "Project Registry module access. Does not independently grant financial-control entitlements.",
      state: "active"
    },
    approval_admin: {
      title: "Approval Admin",
      scope: "Global Mainnet",
      boundary: "Approval and review module access, including the listed project approval, lifecycle, funding and disclosure review modules. Each operation remains subject to server-side RPC checks.",
      state: "active"
    },
    finance_admin: {
      title: "Finance Admin",
      scope: "Global Mainnet",
      boundary: "Administrative Finance, Global Treasury and selected Core/Internal lifecycle module access. It is not Finance & Treasury, Risk, Governance or Custody Signer authority.",
      state: "active"
    },
    core_admin: {
      title: "Core Admin",
      scope: "Exactly one assigned Core slot / project",
      boundary: "Core Project Workspace and assigned-project registry functions. Core Admin authority remains bound to its assigned Core project.",
      state: "scoped"
    },
    internal_admin: {
      title: "Internal Admin",
      scope: "One Internal Project",
      boundary: "Currently blocked pending consistent project-scope enforcement across Internal lifecycle, funding, policy and project RPCs. Assignment does not enable module operations.",
      state: "blocked"
    },
    external_admin: {
      title: "External Admin",
      scope: "One External Project",
      boundary: "Currently blocked pending consistent project-scope enforcement across External review, dApp Service and related project RPCs. Assignment does not enable module operations.",
      state: "blocked"
    }
  });

  const CATEGORIES = [
    { id: "governance", title: "Governance & Security", description: "Admin identity, appointments, access governance and security controls.", icon: "◈" },
    { id: "core", title: "Core Projects & Registry", description: "Core workspace, project registry, approvals, lifecycle and staking governance.", icon: "⌂" },
    { id: "contributors", title: "Contributor Administration", description: "Contributor applications, invitations, approvals, funding and lifecycle.", icon: "♙" },
    { id: "finance", title: "Treasury & Finance", description: "Global Treasury oversight, administrative finance and separate custody controls.", icon: "▤" },
    { id: "external", title: "Internal, External Projects & Services", description: "Project-scoped administration, external funding, custody and dApp services.", icon: "▣" }
  ];

  const QUICK_ACCESS_ORDER = Object.freeze([
    "contributor-applications",
    "financial-custody",
    "project-approvals",
    "global-treasury",
    "core-workspace",
    "admin-invitations"
  ]);

  // This catalogue preserves the existing Admin Dashboard module destinations and role map.
  // Internal/External Admin grants are deliberately not treated as operational while the
  // authoritative Role Governance catalogue marks those legacy roles as blocked.
  const MODULES = [
    { id: "security", category: "governance", title: "Security & Access", description: "Administrator roles, MFA assurance and security controls.", roles: ["super_admin"], href: "admin-security.html", scope: "Super Admin governance route; sensitive controls retain their own authorization checks." },
    { id: "core-team", category: "governance", title: "Core Team", description: "Invite and manage the seven official ALBUKHR Core Team members.", roles: ["super_admin"], href: "admin-core-team.html", scope: "Super Admin only; seven reserved Core slots." },
    { id: "admin-invitations", category: "governance", title: "Admin Invitations", description: "Issue, review and revoke eligible global Mainnet Admin invitations.", roles: ["super_admin"], href: "admin-invitations.html", scope: "Super Admin only; eligible roles remain constrained by invitation governance." },
    { id: "role-governance", category: "governance", title: "Admin Role Governance", description: "Read-only overview of Admin roles, permission boundaries, project scopes and appointment routes.", roles: ["super_admin"], href: "admin-role-governance.html", scope: "Super Admin only; governance overview is read-only." },

    { id: "core-workspace", category: "core", title: "Core Project Workspace", description: "Project-specific workspace for assigned Core Admins and Super Admin oversight.", roles: ["super_admin", "core_admin"], href: "admin-core-project-workspace.html", scope: "Core Admin must have an active assigned Core slot/project; Super Admin access remains subject to page-level gates.", requireCoreBinding: true },
    { id: "project-registry", category: "core", title: "Project Registry", description: "Core project registry administration.", roles: ["super_admin", "registry_admin", "core_admin"], href: "admin-project-registry.html", scope: "Registry Admin has Global Mainnet registry scope; Core Admin registry functions remain limited to its assigned Core project.", requireCoreBinding: true },
    { id: "project-approvals", category: "core", title: "Project Approvals", description: "Core Project approval workflow.", roles: ["super_admin", "approval_admin"], href: "admin-project-approvals.html", scope: "Global review module access; individual approval actions are checked by protected RPCs." },
    { id: "core-lifecycle", category: "core", title: "Core Project Lifecycle", description: "Core treasury, liquidity, staking-term readiness and activation.", roles: ["super_admin", "approval_admin", "finance_admin"], href: "admin-core-lifecycle.html", scope: "Module access only; lifecycle and financial decisions retain separate server-side gates." },
    { id: "core-treasury-configuration", category: "core", title: "Core Treasury Configuration", description: "Configure each Mainnet Core Project liquidity target against the single Governance-activated Global Receiving Wallet.", roles: ["super_admin", "approval_admin", "finance_admin"], href: "admin-core-treasury.html", scope: "Super Admin and Finance Admin may configure targets; Approval Admin access is read-only. The page and protected RPC enforce these limits." },
    { id: "global-wallet-registry", category: "core", title: "Global Receiving Wallet Registry", description: "Submit wallet candidates and inspect the independent verification and Governance activation workflow.", roles: [], activeAdminOnly: true, href: "admin-global-wallet-registry.html", scope: "The page is discoverable to active Admins; its trusted Mainnet RPC grants records and actions only to eligible financial-control roles and enforces separation of duties." },
    { id: "staking-contract", category: "core", title: "Staking Contract V2", description: "Review approved Core staking terms and publish them through the secured V2 publication gate.", roles: ["super_admin", "approval_admin", "finance_admin"], href: "admin-staking-contract-v2.html", scope: "Publication remains subject to the secured V2 gate and backend checks." },

    { id: "contributor-applications", category: "contributors", title: "Contributor Applications", description: "Review Form One submissions, inspect applicant details, verify migration, record decisions and issue onboarding invitations.", roles: ["super_admin"], href: "admin-contributor-applications.html", scope: "Super Admin only. The page independently verifies the active Mainnet Admin context." },
    { id: "contributor-invitations", category: "contributors", title: "Contributor Invitations", description: "Create and securely issue Mainnet Contributor onboarding invitations.", roles: ["super_admin"], href: "admin-contributor-invitations.html", scope: "Super Admin only; one-time invitation and identity rules remain enforced by the backend." },
    { id: "contributor-project-approvals", category: "contributors", title: "Contributor Project Approvals", description: "Review Contributor-owned Internal Projects submitted to Mainnet governance.", roles: ["super_admin", "approval_admin"], href: "admin-contributor-projects.html", scope: "Approval Admin review module; all decisions remain server-authorized." },
    { id: "contributor-funding", category: "contributors", title: "Contributor Funding Assessment", description: "Review itemized Contributor Internal funding plans, approve validated capital requirements and route them to server-controlled liquidity assessment.", roles: ["super_admin", "approval_admin", "finance_admin", "internal_admin"], href: "admin-internal-funding-assessment.html", scope: "Internal Admin is currently blocked pending scope enforcement; Approval Admin and Finance Admin access remains subject to backend assessment gates." },
    { id: "contributor-lifecycle", category: "contributors", title: "Contributor Internal Lifecycle", description: "Internal Project treasury, contract readiness and activation.", roles: ["super_admin", "approval_admin", "finance_admin"], href: "admin-internal-lifecycle.html", scope: "Lifecycle actions remain subject to their protected server-side gates." },

    { id: "global-treasury", category: "finance", title: "Global Treasury", description: "Read-only Mainnet oversight for Core, Internal and External ledgers, receiving-wallet status and dedicated reserve custody.", roles: ["super_admin", "finance_admin"], href: "admin-global-treasury.html", scope: "Dashboard module access is not transaction authority; financial controls remain separately enforced." },
    { id: "finance", category: "finance", title: "Finance", description: "Administrative finance oversight.", roles: ["super_admin", "finance_admin"], href: "admin-module.html?module=finance", scope: "Finance Admin module scope; sensitive financial actions require their own financial-control authorization." },
    { id: "financial-custody", category: "finance", title: "Global Financial Custody", description: "Inspect project custody records and financial-control assignments.", roles: [], activeAdminOnly: true, href: "admin-financial-custody.html", scope: "Active Admin session can open the workspace; project operations require separate Finance & Treasury, Risk, Governance or Custody Signer entitlement." },
    { id: "withdrawals", category: "finance", title: "Withdrawal Review", description: "Review Mainnet withdrawal requests and inspect the read-only A2U reconciliation queue.", roles: ["super_admin", "finance_admin", "approval_admin"], href: "admin-withdrawals.html", scope: "Approval Admin may review withdrawal requests; A2U reconciliation is restricted to Super Admin and Finance Admin. Pi payout execution and manual payment remain disabled." },

    { id: "internal-projects", category: "external", title: "Internal Projects", description: "Internal project scope administration.", roles: ["super_admin", "internal_admin"], href: "admin-module.html?module=internal", scope: "Internal Admin is currently blocked pending complete project-scope enforcement; only the independent Super Admin route is shown as available." },
    { id: "external-projects", category: "external", title: "External Projects", description: "External project scope administration.", roles: ["super_admin", "external_admin"], href: "admin-external-projects.html", scope: "External Admin is currently blocked pending complete project-scope enforcement; only the independent Super Admin route is shown as available." },
    { id: "external-funding", category: "external", title: "External Funding Structure", description: "Review itemized External Mainnet funding plans, run server-side assessments and record capital decisions after due-diligence and risk gates.", roles: ["super_admin", "approval_admin"], href: "admin-external-funding.html", scope: "Approval review route; due-diligence, risk and custody readiness checks remain mandatory." },
    { id: "external-custody", category: "external", title: "External Custody Profiles", description: "Start and govern External custody profiles after approved funding, due diligence and risk gates are ready.", roles: ["super_admin", "approval_admin"], href: "admin-external-custody-profile.html", scope: "Approval review route; project custody and financial-control gates remain mandatory." },
    { id: "dapp-queue", category: "external", title: "Pi dApp Service Queue", description: "Review dApp service requests, inspect quote/payment/audit history, update request status and issue PI quotes.", roles: ["super_admin", "external_admin"], href: "admin-dapp-service-queue-v2.html", scope: "External Admin is currently blocked pending complete project-scope enforcement; Pi payment enablement remains separately controlled." }
  ];

  function label(value) {
    return String(value || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function status(message, isError) {
    const node = $("pageStatus");
    if (!node) return;
    node.textContent = message || "";
    node.className = "page-status" + (isError ? " error" : "");
  }

  function activeCoreBindings(admin) {
    return (Array.isArray(admin.core_projects) ? admin.core_projects : [])
      .filter((item) => item && typeof item === "object" && item.active === true && !item.revoked_at);
  }

  function activeScopedBindings(admin) {
    return (Array.isArray(admin.scoped_projects) ? admin.scoped_projects : [])
      .filter((item) => item && typeof item === "object" && item.active === true && !item.revoked_at);
  }

  function isAssigned(admin, role) {
    return Array.isArray(admin.roles) && admin.roles.includes(role);
  }

  function roleAccessStatus(admin, module) {
    if (module.activeAdminOnly) {
      return { state: "allowed", reason: module.id === "global-wallet-registry" ? "Active Admin session; page-level financial-control authorization still applies" : "Active Admin session" };
    }

    const assigned = module.roles.filter((role) => isAssigned(admin, role));
    const eligible = assigned.filter((role) => {
      if (role === "internal_admin" || role === "external_admin") return false;
      if (role === "core_admin") return activeCoreBindings(admin).length > 0;
      return true;
    });

    if (eligible.length) {
      const primary = eligible.includes("super_admin") ? "Super Admin" : eligible.map((role) => ROLE_META[role]?.title || label(role)).join(", ");
      return { state: "allowed", reason: primary };
    }

    if (assigned.includes("internal_admin") || assigned.includes("external_admin")) {
      return { state: "blocked", reason: "Blocked pending scope enforcement" };
    }

    if (assigned.includes("core_admin") && activeCoreBindings(admin).length === 0) {
      return { state: "scope", reason: "Active Core project binding required" };
    }

    return { state: "role", reason: "Required role not assigned" };
  }

  function moduleSearchText(module) {
    return [module.title, module.description, module.scope, module.category].join(" ").toLowerCase();
  }

  function moduleCard(module, access) {
    const allowed = access.state === "allowed";
    const statusLabel = allowed ? "AUTHORIZED" : (access.state === "blocked" ? "BLOCKED · SCOPE GOVERNANCE" : (access.state === "scope" ? "SCOPE REQUIRED" : "ROLE REQUIRED"));
    const className = "module-card " + (allowed ? "is-authorized" : "is-restricted " + access.state);
    const icon = allowed ? "↗" : (access.state === "blocked" ? "⊘" : "▣");
    const body = '<div class="module-card-top"><span class="module-status ' + (allowed ? "authorized" : "restricted") + '">' + statusLabel + '</span><span class="module-arrow" aria-hidden="true">' + icon + '</span></div>' +
      '<h3>' + escapeHtml(module.title) + '</h3>' +
      '<p>' + escapeHtml(module.description) + '</p>' +
      '<div class="module-scope"><b>Access boundary</b><span>' + escapeHtml(module.scope) + '</span></div>' +
      '<small class="module-access-reason">' + escapeHtml(access.reason) + '</small>';

    if (allowed) {
      return '<a class="' + className + '" href="' + escapeHtml(module.href) + '" data-module-id="' + escapeHtml(module.id) + '">' + body + '</a>';
    }
    return '<article class="' + className + '" aria-disabled="true" data-module-id="' + escapeHtml(module.id) + '">' + body + '</article>';
  }

  function renderModules(admin) {
    const host = $("modules");
    if (!host) return;
    const search = String($("moduleSearch")?.value || "").trim().toLowerCase();
    renderedModules = MODULES.map((module) => ({ module, access: roleAccessStatus(admin, module) }));
    const filtered = renderedModules.filter(({ module }) => !search || moduleSearchText(module).includes(search));
    const authorizedCount = filtered.filter(({ access }) => access.state === "allowed").length;

    host.innerHTML = CATEGORIES.map((category) => {
      const items = filtered.filter(({ module }) => module.category === category.id);
      if (!items.length) return "";
      const available = items.filter(({ access }) => access.state === "allowed").length;
      const cards = items.map(({ module, access }) => moduleCard(module, access)).join("");
      return '<details class="module-category" data-category="' + category.id + '">' +
        '<summary><span class="category-icon" aria-hidden="true">' + category.icon + '</span>' +
        '<span class="category-copy"><b>' + escapeHtml(category.title) + '</b><small>' + escapeHtml(category.description) + '</small></span>' +
        '<span class="category-count">' + available + ' / ' + items.length + ' available</span><span class="category-chevron" aria-hidden="true">⌄</span></summary>' +
        '<div class="category-content"><div class="module-grid">' + cards + '</div></div></details>';
    }).join("") || '<div class="empty-state">No administration modules match your search.</div>';

    const count = $("moduleCount");
    if (count) count.textContent = filtered.length + " modules";
    const searchStatus = $("moduleSearchStatus");
    if (searchStatus) {
      searchStatus.textContent = search
        ? (filtered.length + " result(s), " + authorizedCount + " available to your current roles.")
        : (authorizedCount + " of " + filtered.length + " modules currently available to your roles.");
    }
    if (search) host.querySelectorAll("details.module-category").forEach((details) => { details.open = true; });
  }

  function renderQuickAccess(admin) {
    const host = $("quickAccess");
    if (!host) return;
    const priority = new Map(QUICK_ACCESS_ORDER.map((id, index) => [id, index]));
    const candidates = renderedModules
      .filter(({ access }) => access.state === "allowed")
      .sort((a, b) => (priority.get(a.module.id) ?? 999) - (priority.get(b.module.id) ?? 999))
      .slice(0, 4);
    if (!candidates.length) {
      host.innerHTML = '<div class="empty-state">No quick-access modules are available for the current role context.</div>';
      return;
    }
    host.innerHTML = candidates.map(({ module }) =>
      '<a class="quick-access-card" href="' + escapeHtml(module.href) + '"><span class="quick-access-mark">' + escapeHtml(module.title.slice(0, 1)) + '</span><span><b>' + escapeHtml(module.title) + '</b><small>' + escapeHtml(module.category === "governance" ? "Governance & Security" : module.category === "core" ? "Core Projects & Registry" : module.category === "contributors" ? "Contributor Administration" : module.category === "finance" ? "Treasury & Finance" : "Projects & Services") + '</small></span><span class="quick-arrow" aria-hidden="true">↗</span></a>'
    ).join("");
  }

  function renderRoleChips(admin) {
    const host = $("roles");
    const roles = Array.isArray(admin.roles) ? admin.roles : [];
    if (!roles.length) {
      host.innerHTML = '<span class="role-chip empty-chip">No active legacy Admin role returned</span>';
      return;
    }
    host.innerHTML = roles.map((role) => {
      const meta = ROLE_META[role];
      const blocked = meta && meta.state === "blocked";
      return '<span class="role-chip ' + (blocked ? "blocked" : "") + '">' + escapeHtml(meta?.title || label(role)) + (blocked ? ' <small>BLOCKED</small>' : '') + '</span>';
    }).join("");
  }

  function renderRoleAccess(admin) {
    const host = $("roleAccessList");
    const roles = Array.isArray(admin.roles) ? admin.roles : [];
    if (!roles.length) {
      host.innerHTML = '<div class="empty-state">No active legacy Admin role was returned by the Mainnet security context.</div>';
      return;
    }
    host.innerHTML = roles.map((role) => {
      const meta = ROLE_META[role] || { title: label(role), scope: "Not catalogued", boundary: "The current Mainnet role catalogue did not return a documented permission boundary for this role.", state: "unknown" };
      const isBlocked = meta.state === "blocked";
      let badge = isBlocked ? "BLOCKED" : (role === "core_admin" ? "PROJECT-SCOPED" : "ASSIGNED");
      if (role === "core_admin" && activeCoreBindings(admin).length === 0) badge = "SCOPE NOT RETURNED";
      return '<article class="role-access-card ' + (isBlocked ? "role-blocked" : "") + '"><div class="role-access-heading"><div><b>' + escapeHtml(meta.title) + '</b><small>' + escapeHtml(meta.scope) + '</small></div><span class="role-state ' + (isBlocked ? "blocked" : "") + '">' + badge + '</span></div><p>' + escapeHtml(meta.boundary) + '</p></article>';
    }).join("");
  }

  function firstValue(record, keys) {
    for (const key of keys) {
      const value = record && record[key];
      if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
    }
    return "";
  }

  function renderCoreScopes(admin) {
    const host = $("coreScopeList");
    const bindings = activeCoreBindings(admin);
    if (!bindings.length) {
      host.textContent = "No active Core project binding was returned for this account.";
      return;
    }
    host.innerHTML = bindings.map((binding, index) => {
      const title = firstValue(binding, ["project_name", "name", "title"]) || (binding.core_slot != null ? "Core Slot " + binding.core_slot : "Assigned Core Project " + (index + 1));
      const code = firstValue(binding, ["project_code", "slug", "id", "core_project_id"]);
      return '<div class="scope-item"><b>' + escapeHtml(title) + '</b>' + (code ? '<small>' + escapeHtml(code) + '</small>' : '') + '</div>';
    }).join("");
  }

  function renderScopedScopes(admin) {
    const host = $("scopedScopeList");
    const bindings = activeScopedBindings(admin);
    if (!bindings.length) {
      host.textContent = "No active project-scoped binding was returned for this account.";
      return;
    }
    host.innerHTML = bindings.map((binding) => {
      const role = label(binding.role || "Project scoped");
      const project = firstValue(binding, ["project_name", "name", "project_code", "project_id"]) || "Project reference unavailable";
      const state = (binding.role === "internal_admin" || binding.role === "external_admin") ? " · role currently blocked" : "";
      return '<div class="scope-item"><b>' + escapeHtml(role + state) + '</b><small>' + escapeHtml(project) + '</small></div>';
    }).join("");
  }

  function render(admin, mfa) {
    currentAdmin = admin;
    currentMfa = mfa;
    const email = admin.email || admin.email_snapshot || "Authenticated administrator";
    $("adminEmail").textContent = email;
    $("adminId").textContent = admin.user_id || "Authenticated session";
    $("adminAvatar").textContent = String(email).trim().charAt(0).toUpperCase() || "A";
    $("adminStatus").textContent = label(admin.status);
    $("mfaStatus").textContent = mfa.verified ? "AAL2 verified" : (mfa.required ? "Required" : "Not required");
    $("adminVerified").textContent = admin.status === "active" ? "ACTIVE ADMIN" : label(admin.status);
    $("adminVerified").classList.toggle("warning", admin.status !== "active");
    $("securityState").innerHTML = '<span class="state-dot"></span>' + (mfa.verified ? "Authenticated · AAL2 verified" : "Authenticated");

    const core = activeCoreBindings(admin);
    const scoped = activeScopedBindings(admin);
    $("coreCount").textContent = String(core.length);
    $("scopedCount").textContent = String(scoped.length);
    $("testnetAccess").textContent = admin.testnet_access === true ? "Granted" : "No";
    $("roleCount").textContent = (Array.isArray(admin.roles) ? admin.roles.length : 0) + " roles";

    const testnetLink = $("testnetAdminLink");
    if (testnetLink) testnetLink.hidden = !(admin.testnet_access === true && (!admin.mfa_required || mfa.verified));

    renderRoleChips(admin);
    renderRoleAccess(admin);
    renderCoreScopes(admin);
    renderScopedScopes(admin);
    renderModules(admin);
    renderQuickAccess(admin);
  }

  async function initializeAuthorizedDashboard() {
    if (!A() || !window.AlbukhrEnvironment?.isMainnet()) throw new Error("Admin Control Center is unavailable.");
    await A().init();
    const admin = await A().requireAdmin({ redirect: false, preserveSessionOnContextError: true });
    if (!admin) {
      window.location.replace("admin-login.html");
      return;
    }
    if (admin.is_admin !== true || admin.status !== "active") throw new Error("Active Admin authorization was not returned.");
    const mfa = await A().ensureMfa();
    if (admin.mfa_required && !mfa.verified) {
      window.location.replace("admin-mfa.html");
      return;
    }
    render(admin, mfa);
    status("Admin authorization verified. Role and scope are loaded from the Mainnet security context.");
  }

  async function init() {
    try {
      await initializeAuthorizedDashboard();
    } catch (error) {
      console.error("[ALBUKHR ADMIN DASHBOARD]", error);
      const message = String(error?.message || error || "");
      if (/mfa|aal2|factor|authenticator/i.test(message)) {
        status("Admin session requires security verification.", true);
        window.setTimeout(() => window.location.replace("admin-mfa.html"), 500);
        return;
      }
      status("Admin authorization could not be verified. Retrying secure session…", true);
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        const refreshedSession = await A()?.refreshSession();
        if (!refreshedSession?.user) throw new Error("Authenticated session could not be refreshed.");
        const admin = await A()?.requireAdmin({ redirect: false, preserveSessionOnContextError: true });
        if (!admin || admin.is_admin !== true || admin.status !== "active") throw new Error("Active Admin authorization was not returned.");
        const mfa = await A().ensureMfa();
        if (admin.mfa_required && !mfa.verified) {
          window.location.replace("admin-mfa.html");
          return;
        }
        render(admin, mfa);
        status("Admin authorization verified. Role and scope are loaded from the Mainnet security context.");
      } catch (retryError) {
        console.error("[ALBUKHR ADMIN DASHBOARD RETRY]", retryError);
        const retryMessage = String(retryError?.message || retryError || "");
        if (/mfa|aal2|factor|authenticator/i.test(retryMessage)) {
          status("Admin session requires security verification.", true);
          window.setTimeout(() => window.location.replace("admin-mfa.html"), 500);
          return;
        }
        status("Admin authorization failed. Returning to secure login.", true);
        window.setTimeout(() => window.location.replace("admin-login.html"), 900);
      }
    }
  }

  $("logoutButton")?.addEventListener("click", async () => {
    try {
      await A()?.signOut();
    } finally {
      window.location.replace("admin-login.html");
    }
  });

  $("moduleSearch")?.addEventListener("input", () => {
    if (!currentAdmin) return;
    renderModules(currentAdmin);
    renderQuickAccess(currentAdmin);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) {
      event.preventDefault();
      $("moduleSearch")?.focus();
    }
  });

  init();
})(window, document);
