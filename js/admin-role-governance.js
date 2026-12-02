(function (window, document) {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const AUTH = () => window.AlbukhrSupabaseAdminAuth;
  const ADMIN_LOGIN_PAGE = "admin-login.html";
  const ADMIN_MFA_PAGE = "admin-mfa.html";

  const LEGACY_ROLES = [
    "super_admin", "registry_admin", "approval_admin", "finance_admin",
    "core_admin", "internal_admin", "external_admin"
  ];

  const ROLE_DEFS = [
    {code:"super_admin",name:"Super Admin",category:"Legacy Admin role",scope:"Platform-wide",permission:"Full ALBUKHR governance oversight and control of Admin appointments. Protected from generic invitation and self-promotion.",route:"Protected; no generic appointment route.",state:"protected"},
    {code:"registry_admin",name:"Registry Admin",category:"Legacy Admin role",scope:"Global Mainnet",permission:"Project Registry module access. Does not independently grant financial-control entitlements.",route:"Global Admin Invitation workflow.",state:"catalogue"},
    {code:"approval_admin",name:"Approval Admin",category:"Legacy Admin role",scope:"Global Mainnet",permission:"Approval and review module access, including project approvals and listed lifecycle, funding and disclosure review modules. Each operation remains subject to server-side RPC checks.",route:"Global Admin Invitation workflow.",state:"catalogue"},
    {code:"finance_admin",name:"Finance Admin",category:"Legacy Admin role",scope:"Global Mainnet",permission:"Administrative Finance, Global Treasury and selected Core/Internal lifecycle module access. It is not Finance & Treasury, Risk, Governance or Custody Signer authority.",route:"Global Admin Invitation workflow.",state:"catalogue"},
    {code:"core_admin",name:"Core Admin",category:"Legacy Admin role",scope:"Exactly one assigned Core slot / project",permission:"Core Project Workspace and assigned-project registry functions. Core Admin authority remains bound to its assigned Core project.",route:"Dedicated seven-slot Core Team invitation workflow.",state:"special"},
    {code:"internal_admin",name:"Internal Admin",category:"Legacy Admin role",scope:"One Internal Project",permission:"Internal Project administration is intended to be project-scoped. Do not enable until all Internal lifecycle, funding, policy and project RPCs consistently enforce the binding with no global-role fallback.",route:"Project-scoped; currently blocked.",state:"blocked"},
    {code:"external_admin",name:"External Admin",category:"Legacy Admin role",scope:"One External Project",permission:"External Project administration is intended to be project-scoped. Do not enable until External review, dApp Service and related project RPCs consistently enforce the binding with no global-role fallback.",route:"Project-scoped; currently blocked.",state:"blocked"},
    {code:"contributor_admin",name:"Contributor Admin",category:"Planned Admin role",scope:"Contributor domain; not yet defined",permission:"No live permission contract. Do not grant this role or infer permissions from Contributor invitations or existing Contributor workflows.",route:"Not implemented.",state:"planned"},
    {code:"finance_treasury",name:"Finance & Treasury",category:"Financial-control entitlement",scope:"Global or one Mainnet project",permission:"Verifies custody evidence, reconciles balances, reviews Treasury controls and proposes approved financial operations. Cannot approve its own submissions.",route:"Financial-Control Role workflow in Security & Access.",state:"financial"},
    {code:"risk_compliance",name:"Risk & Compliance",category:"Financial-control entitlement",scope:"Global or one Mainnet project",permission:"Reviews risk classification, reserve eligibility, stress exposure, control exceptions and risk clearances. Cannot initiate or execute custody movements.",route:"Financial-Control Role workflow in Security & Access.",state:"financial"},
    {code:"governance",name:"Governance",category:"Financial-control entitlement",scope:"Global or one Mainnet project",permission:"Approves controlled policy decisions, financial exceptions and restricted-state reopening after independent verification. Cannot alter historical evidence.",route:"Financial-Control Role workflow in Security & Access.",state:"financial"},
    {code:"custody_signer",name:"Custody Signer",category:"Financial-control entitlement",scope:"Global or one Mainnet project",permission:"Executes custody movements only under approved dual-control instructions. Cannot create and approve the same entitlement or transaction.",route:"Financial-Control Role workflow in Security & Access.",state:"financial"},
    {code:"engineering_security",name:"Engineering & Security Reviewer",category:"Special reviewer authority",scope:"One Core Project",permission:"Project-scoped reviewer authority for Core Project Preparation. It is not a value in the legacy Admin role enum and does not replace the independent reviewer workflow.",route:"Core Project Preparation authority request and approval workflow.",state:"special"}
  ];

  function fail(message) { throw new Error(String(message || "Admin Role Governance could not be completed.")); }

  function setStatus(message, isError) {
    const node = $("pageStatus");
    if (!node) return;
    node.textContent = message || "";
    node.className = "status" + (isError ? " error" : "");
  }

  function assertMainnet() {
    const env = window.ALBukhrEnvironment;
    if (!env || typeof env.isKnown !== "function" || typeof env.isMainnet !== "function" || !env.isKnown() || !env.isMainnet()) {
      fail("Admin Role Governance is available only on ALBUKHR MAINNET.");
    }
    const core = window.ALBUKHR_SUPABASE;
    if (!core || !core.client || String(core.environment).toLowerCase() !== "mainnet" || String(core.network).toLowerCase() !== "mainnet") {
      fail("Mainnet Supabase Core is unavailable or has the wrong network.");
    }
    return core.client;
  }

  function label(value) {
    return String(value || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function fmtDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function cell(row, value, className) {
    const node = el("td", className || "", value == null || value === "" ? "—" : value);
    row.appendChild(node);
    return node;
  }

  function showEmpty(host, colspan, message) {
    host.replaceChildren();
    const row = document.createElement("tr");
    const item = el("td", "empty-cell", message);
    item.colSpan = colspan;
    row.appendChild(item);
    host.appendChild(row);
  }

  async function requireFreshSuperAdmin() {
    assertMainnet();
    const auth = AUTH();
    if (!auth) fail("ALBUKHR Admin Auth engine is unavailable.");
    await auth.init();

    let admin = await auth.requireSuperAdmin({redirect:false,preserveSessionOnContextError:true});
    if (!admin) {
      window.location.replace(ADMIN_LOGIN_PAGE);
      return null;
    }

    const mfa = await auth.ensureMfa();
    const assurance = await assertMainnet().auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (!mfa || mfa.required !== true || mfa.verified !== true || !assurance.data || assurance.data.currentLevel !== "aal2") {
      window.location.replace(ADMIN_MFA_PAGE);
      return null;
    }

    admin = await auth.refreshAdminContext();
    if (!admin || admin.is_admin !== true || admin.status !== "active" || !Array.isArray(admin.roles) || !admin.roles.includes("super_admin") || admin.mfa_required !== true) {
      fail("Current active Mainnet Super Admin authority could not be re-verified.");
    }
    return admin;
  }

  async function rpc(name) {
    const response = await assertMainnet().schema("albukhr_security").rpc(name, {});
    if (response.error) throw response.error;
    const data = Array.isArray(response.data) ? response.data[0] : response.data;
    if (!data || data.success !== true) fail(data && data.message ? data.message : ("The Mainnet governance RPC " + name + " returned an invalid response."));
    return data;
  }

  function getActiveRoles(admin) {
    return (Array.isArray(admin.roles) ? admin.roles : []).filter((role) => role && role.active === true && !role.revoked_at);
  }
  function getActiveCoreBindings(admin) {
    return (Array.isArray(admin.core_bindings) ? admin.core_bindings : []).filter((binding) => binding && binding.active === true && !binding.revoked_at);
  }
  function getActiveScopedBindings(admin) {
    return (Array.isArray(admin.scoped_bindings) ? admin.scoped_bindings : []).filter((binding) => binding && binding.active === true && !binding.revoked_at);
  }

  function statusForRole(def, invitationCatalogue, financialCatalog) {
    if (def.state === "protected") return {text:"Protected • not assignable",className:"state-protected"};
    if (def.state === "planned") return {text:"Planned • not implemented",className:"state-planned"};
    if (def.state === "blocked") return {text:"Blocked pending scope enforcement",className:"state-blocked"};
    if (def.code === "core_admin") return {text:"Dedicated Core Team flow",className:"state-special"};
    if (def.code === "engineering_security") return {text:"Separate reviewer authority",className:"state-special"};
    if (def.state === "catalogue") {
      const entry = invitationCatalogue.find((item) => item && item.role_code === def.code);
      if (!entry) return {text:"Not found in current invitation catalogue",className:"state-blocked"};
      if (entry.eligibility_state === "eligible" && entry.enabled_for_invitation === true) return {text:"Eligible for invitation",className:"state-eligible"};
      return {text:label(entry.eligibility_state || "unavailable"),className:"state-blocked"};
    }
    if (def.state === "financial") {
      const entry = financialCatalog.find((item) => item && item.role_code === def.code);
      if (entry && entry.enabled === true) return {text:"Enabled • separate entitlement",className:"state-eligible"};
      return {text:"Unavailable in financial catalogue",className:"state-blocked"};
    }
    return {text:"Review required",className:"state-blocked"};
  }

  function renderRoleMatrix(data, finance) {
    const host = $("roleMatrixRows");
    const invitationCatalogue = Array.isArray(data.invitation_catalogue) ? data.invitation_catalogue : [];
    const financialCatalog = Array.isArray(finance.catalog) ? finance.catalog : [];
    host.replaceChildren();
    ROLE_DEFS.forEach((def) => {
      const row = document.createElement("tr");
      const roleCell = el("td","role-cell");
      roleCell.appendChild(el("b","",def.name));
      roleCell.appendChild(el("small","code",def.code));
      row.appendChild(roleCell);
      cell(row,def.category); cell(row,def.scope); cell(row,def.permission,"permission-cell"); cell(row,def.route);
      const state = statusForRole(def,invitationCatalogue,financialCatalog);
      const stateCell = el("td");
      stateCell.appendChild(el("span","state-pill "+state.className,state.text));
      row.appendChild(stateCell);
      host.appendChild(row);
    });
    $("legacyRoleCount").textContent = String(LEGACY_ROLES.length);
    $("financialRoleTypeCount").textContent = String(financialCatalog.filter((item) => item.enabled === true).length);
  }

  function scopeText(admin) {
    const scopes = [];
    getActiveCoreBindings(admin).forEach((binding) => scopes.push("Core Slot " + String(binding.core_slot)));
    getActiveScopedBindings(admin).forEach((binding) => scopes.push(label(binding.role) + " • " + String(binding.project_id || "Project-scoped")));
    return scopes.length ? scopes.join("; ") : "No active project-scoped binding";
  }

  function renderAdminDirectory(data) {
    const host = $("adminRows");
    const admins = Array.isArray(data.admins) ? data.admins : [];
    const active = admins.filter((admin) => admin.status === "active");
    const activeMfa = active.filter((admin) => admin.mfa_required === true).length;
    const superAdmins = admins.filter((admin) => admin.status === "active" && getActiveRoles(admin).some((role) => role.role === "super_admin")).length;
    const coreCount = admins.reduce((total, admin) => total + getActiveCoreBindings(admin).length, 0);
    $("activeAdminCount").textContent = String(active.length);
    $("adminMfaSummary").textContent = activeMfa + " of " + active.length + " active accounts require MFA";
    $("superAdminCount").textContent = String(superAdmins);
    $("coreBindingCount").textContent = String(coreCount);
    $("authorizationMode").textContent = superAdmins === 1 ? "Single-Super-Admin mode" : (superAdmins > 1 ? "Dual-Super-Admin mode" : "No active Super Admin");
    host.replaceChildren();
    if (!admins.length) { showEmpty(host,5,"No Mainnet Admin accounts were returned."); return; }
    admins.forEach((admin) => {
      const row = document.createElement("tr");
      const identity = el("td","identity-cell");
      identity.appendChild(el("b","",admin.email_snapshot || "Admin account"));
      identity.appendChild(el("small","code",String(admin.user_id || "")));
      row.appendChild(identity);
      const statusCell = el("td");
      statusCell.appendChild(el("span","state-pill "+(admin.status === "active" ? "state-eligible" : "state-blocked"),label(admin.status)));
      row.appendChild(statusCell);
      cell(row,admin.mfa_required === true ? "Required" : "Not required");
      const activeRoles = getActiveRoles(admin).map((role) => label(role.role));
      const allRoles = (Array.isArray(admin.roles) ? admin.roles : []).filter((role) => role && (role.active !== true || role.revoked_at)).map((role) => label(role.role)+" (historical/inactive)");
      cell(row,activeRoles.concat(allRoles).join(", ") || "No active legacy Admin role");
      cell(row,scopeText(admin));
      host.appendChild(row);
    });
  }

  function renderFinancialAssignments(data, finance) {
    const host = $("financialRows");
    const assignments = Array.isArray(data.financial_assignments) ? data.financial_assignments : [];
    const admins = new Map((Array.isArray(data.admins) ? data.admins : []).map((admin) => [admin.user_id,admin]));
    const catalog = Array.isArray(finance.catalog) ? finance.catalog : [];
    host.replaceChildren();
    if (!assignments.length) showEmpty(host,5,"No Financial-Control role grants have been recorded on Mainnet.");
    else assignments.forEach((assignment) => {
      const row = document.createElement("tr");
      const target = admins.get(assignment.target_user_id);
      const targetCell = el("td","identity-cell");
      targetCell.appendChild(el("b","",target && target.email_snapshot ? target.email_snapshot : "Admin account"));
      targetCell.appendChild(el("small","code",String(assignment.target_user_id || "")));
      row.appendChild(targetCell);
      const found = catalog.find((item) => item.role_code === assignment.role_code);
      cell(row,found && found.display_name ? found.display_name : label(assignment.role_code));
      cell(row,assignment.scope_type === "project" ? "Project • "+String(assignment.project_id || "—") : "Global Mainnet");
      cell(row,fmtDate(assignment.granted_at));
      const stateCell = el("td");
      stateCell.appendChild(el("span","state-pill "+(assignment.active === true ? "state-eligible" : "state-blocked"),assignment.active === true ? "Active" : "Revoked"));
      row.appendChild(stateCell);
      host.appendChild(row);
    });
    const pending = Array.isArray(finance.pending_requests) ? finance.pending_requests : [];
    $("financialPending").textContent = pending.length
      ? pending.length+" financial-control request(s) are awaiting a distinct second Super Admin approval."
      : "No financial-control requests are currently awaiting a second Super Admin approval.";
  }

  function renderAppointmentEvents(data, governance) {
    const host = $("appointmentEvents");
    const events = Array.isArray(data.events) ? data.events : [];
    const admins = new Map((Array.isArray(governance.admins) ? governance.admins : []).map((admin) => [admin.user_id,admin]));
    $("eventCount").textContent = String(data.total_event_count == null ? events.length : data.total_event_count);
    host.replaceChildren();
    if (!events.length) {
      host.appendChild(el("p","empty-cell","No Mainnet Admin appointment events were returned by the unified audit register."));
    } else {
      events.forEach((event) => {
        const actor = admins.get(event.actor_user_id);
        const target = admins.get(event.target_user_id);
        const card = el("article","event-card");
        const head = el("div","event-head");
        head.appendChild(el("b","",label(event.event_type)));
        head.appendChild(el("time","",fmtDate(event.occurred_at)));
        card.appendChild(head);
        const source = label(event.event_source || "admin");
        const sourceLine = el("small","event-source",source+" • "+label(event.event_type));
        card.appendChild(sourceLine);
        card.appendChild(el("p","","Role: "+label(event.role_code)+" • Scope: "+label(event.scope_type)));
        if (event.core_slot != null) card.appendChild(el("small","","Core Slot: "+String(event.core_slot)));
        if (event.event_details && (event.event_details.project_name || event.event_details.project_code)) {
          card.appendChild(el("small","","Project: "+String(event.event_details.project_name || event.event_details.project_code)));
        }
        card.appendChild(el("small","","Actor: "+(actor && actor.email_snapshot ? actor.email_snapshot : String(event.actor_user_id || "—"))));
        if (event.target_user_id) card.appendChild(el("small","","Target: "+(target && target.email_snapshot ? target.email_snapshot : String(event.target_user_id))));
        if (event.invitation_id) card.appendChild(el("small","","Invitation: "+String(event.invitation_id)));
        if (event.reason) card.appendChild(el("small","","Reason: "+String(event.reason)));
        card.appendChild(el("small","code","Event ID: "+String(event.event_id || "—")));
        host.appendChild(card);
      });
    }
    const returned = data.returned_event_count == null ? events.length : data.returned_event_count;
    const total = data.total_event_count == null ? events.length : data.total_event_count;
    $("auditCoverage").textContent = "Unified Mainnet audit: "+returned+" event(s) returned; "+total+" total event(s) available."+(data.has_more ? " The register contains additional older events beyond the 250-event display limit." : " All available events are included.");
  }

  async function loadWorkspace() {
    const button = $("refreshButton");
    if (button) button.disabled = true;
    try {
      setStatus("Re-validating Super Admin AAL2 and loading Mainnet governance and unified audit state...");
      const admin = await requireFreshSuperAdmin();
      if (!admin) fail("Super Admin AAL2 authorization is required.");
      const [governance,finance,audit] = await Promise.all([
        rpc("get_admin_role_governance_workspace_v1"),
        rpc("get_financial_control_role_workspace"),
        rpc("get_admin_appointment_audit_workspace_v2")
      ]);
      if (governance.network !== "mainnet" || finance.network !== "mainnet" || audit.network !== "mainnet") {
        fail("One or more governance services returned a non-Mainnet payload.");
      }
      if (!Array.isArray(audit.events)) fail("The unified Mainnet audit RPC returned an invalid events collection.");
      renderRoleMatrix(governance,finance);
      renderAdminDirectory(governance);
      renderFinancialAssignments(governance,finance);
      renderAppointmentEvents(audit,governance);
      $("securityState").textContent = "Active Super Admin • AAL2 verified";
      setStatus("Mainnet Admin governance and unified appointment audit loaded successfully.");
    } catch (error) {
      console.error("[ALBUKHR ADMIN ROLE GOVERNANCE]",error);
      setStatus(error && error.message ? error.message : "Could not load Admin governance data.",true);
      throw error;
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function init() {
    try {
      assertMainnet();
      await loadWorkspace();
    } catch (error) {
      console.error("[ALBUKHR ADMIN ROLE GOVERNANCE INIT]",error);
      $("securityState").textContent = "Security verification failed";
      if (/AAL2|MFA|multi-factor/i.test(String(error && error.message || error))) {
        window.location.replace(ADMIN_MFA_PAGE);
      } else if (/Super Admin|active Admin|authorization/i.test(String(error && error.message || error))) {
        $("roleMatrixRows").replaceChildren();
        showEmpty($("roleMatrixRows"),6,"Super Admin authorization is required.");
      }
    }
  }

  $("refreshButton")?.addEventListener("click",() => { loadWorkspace().catch(() => {}); });
  $("logoutButton")?.addEventListener("click",async () => {
    try { await AUTH()?.signOut(); }
    finally { window.location.replace(ADMIN_LOGIN_PAGE); }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",init,{once:true});
  else init();
})(window,document);
