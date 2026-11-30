(function (window, document) {
  "use strict";

  const LOGIN_PAGE = "admin-login.html";
  const MFA_PAGE = "admin-mfa.html";
  const SCHEMA = "albukhr_security";
  const $ = (id) => document.getElementById(id);
  let workspace = null;
  let selectedRecord = null;
  let working = false;

  function fail(message) { throw new Error(String(message || "Registry authorization failed.")); }
  function status(message, error) {
    const el = $("pageStatus");
    el.textContent = message || "";
    el.className = "status" + (error ? " error" : "");
  }
  function api() {
    if (!window.AlbukhrSupabaseAdminAuth) fail("ALBUKHR Admin Auth is unavailable.");
    return window.AlbukhrSupabaseAdminAuth;
  }
  function client() {
    const env = window.ALBukhrEnvironment;
    if (!env || typeof env.isKnown !== "function" || !env.isKnown() || !env.isMainnet()) {
      fail("Global Wallet Registry is available only on the configured ALBUKHR Mainnet Admin host.");
    }
    const core = window.ALBUKHR_SUPABASE;
    if (!core || !core.client || String(core.environment || "").toLowerCase() !== "mainnet" || String(core.network || "").toLowerCase() !== "mainnet") {
      fail("Authoritative Mainnet Supabase Core is unavailable or has the wrong network.");
    }
    return core.client;
  }
  async function requireAal2Admin() {
    const auth = api();
    await auth.init();
    const admin = await auth.requireAdmin({ redirect: false });
    if (!admin) { window.location.replace(LOGIN_PAGE); fail("An active Mainnet Admin session is required."); }
    if (admin.is_admin !== true || admin.status !== "active" || admin.mfa_required !== true) {
      fail("An active Admin account with mandatory MFA is required.");
    }
    const mfa = await auth.ensureMfa();
    const assurance = await client().auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (!mfa || mfa.required !== true || mfa.verified !== true || !assurance.data || assurance.data.currentLevel !== "aal2") {
      window.location.replace(MFA_PAGE);
      fail("Complete MFA verification to AAL2 before opening the wallet registry.");
    }
    const refreshed = await auth.refreshAdminContext();
    if (!refreshed || refreshed.is_admin !== true || refreshed.status !== "active") fail("The Mainnet security layer no longer recognizes this account as an active Admin.");
    return refreshed;
  }
  async function rpc(name, args) {
    const result = await client().schema(SCHEMA).rpc(name, args || {});
    if (result.error) throw result.error;
    return result.data;
  }
  function safeText(v) { return String(v == null ? "" : v); }
  function pretty(v) { return safeText(v || "not recorded").replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()); }
  function date(v) {
    if (!v) return "Not recorded";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "Not recorded" : d.toLocaleString();
  }
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = safeText(text);
    return el;
  }
  function buttonText(btn, text, disabled) {
    btn.textContent = text;
    btn.disabled = Boolean(disabled);
  }
  function currentActor() { return workspace && workspace.actor_user_id ? workspace.actor_user_id : null; }

  async function load() {
    if (working) return;
    working = true;
    buttonText($("refreshButton"), "Refreshing...", true);
    status("Verifying Mainnet Admin authorization and loading wallet registry...");
    try {
      await requireAal2Admin();
      const data = await rpc("get_global_receiving_wallet_admin_workspace_v1", {});
      if (!data || data.success !== true || data.authorized !== true || data.network !== "mainnet") {
        fail(data && data.message ? data.message : "Trusted registry workspace did not authorize this account.");
      }
      workspace = data;
      $("securityState").textContent = "MAINNET • AAL2 VERIFIED";
      renderAll();
      status("Authorized Mainnet registry workspace loaded. No payment or project financial records were changed.");
    } catch (error) {
      console.error("[ALBUKHR GLOBAL WALLET REGISTRY]", error);
      status(error && error.message ? error.message : "Wallet registry could not be loaded.", true);
      $("securityState").textContent = "ACCESS BLOCKED";
      $("submitPermission").textContent = "Registry actions are unavailable. The active Admin must have global financial-control scope or Super Admin authority.";
      $("registryRecords").replaceChildren(node("div", "empty", "No authorized registry records are available."));
    } finally {
      working = false;
      buttonText($("refreshButton"), "Refresh", false);
    }
  }
  function renderAll() {
    renderActiveWallet();
    renderPermissions();
    renderRecords();
    renderEvents();
    renderSelected();
  }
  function renderActiveWallet() {
    const active = (workspace.records || []).find(r => r.status === "active");
    if (active) {
      $("activeWalletHeading").textContent = "Global receiving wallet active";
      $("activeWalletText").textContent = active.wallet_address;
      $("activeWalletBadge").textContent = "ACTIVE";
      $("activeWalletBadge").className = "state-pill active";
    } else {
      const latest = (workspace.records || [])[0];
      $("activeWalletHeading").textContent = "No active global receiving wallet";
      $("activeWalletText").textContent = latest ? "Latest registry version: " + pretty(latest.status) + ". " + (workspace.message || "") : "No Mainnet PI U2A receiving-wallet candidate has been submitted.";
      $("activeWalletBadge").textContent = latest ? pretty(latest.status).toUpperCase() : "NOT REGISTERED";
      $("activeWalletBadge").className = "state-pill pending";
    }
  }
  function renderPermissions() {
    const p = workspace.permissions || {};
    const roleNames = [];
    if (p.is_super_admin) roleNames.push("Super Admin");
    if (p.finance_treasury) roleNames.push("Finance/Treasury");
    if (p.custody_signer) roleNames.push("Custody Signer");
    if (p.governance) roleNames.push("Governance");
    if (p.risk_compliance) roleNames.push("Risk/Compliance");
    $("submitPermission").textContent = roleNames.length ? "Recognized authority: " + roleNames.join(" • ") : "Read access granted; no wallet lifecycle write permission is assigned to this account.";
    const form = $("candidateForm");
    const canSubmit = p.can_submit === true;
    Array.from(form.elements).forEach(el => { el.disabled = !canSubmit; });
    buttonText($("submitCandidateButton"), "Submit candidate", !canSubmit);
  }
  function renderRecords() {
    const host = $("registryRecords");
    host.replaceChildren();
    const records = Array.isArray(workspace.records) ? workspace.records : [];
    if (!records.length) {
      host.appendChild(node("div", "empty", "No wallet candidates or active registry versions have been recorded."));
      selectedRecord = null;
      return;
    }
    records.forEach(record => {
      const card = node("button", "record-card" + (selectedRecord && selectedRecord.id === record.id ? " selected" : ""));
      card.type = "button";
      card.setAttribute("aria-pressed", String(Boolean(selectedRecord && selectedRecord.id === record.id)));
      const top = node("div", "record-top");
      top.appendChild(node("strong", "", "Version " + record.version_number));
      top.appendChild(node("span", "state-tag state-" + record.status, pretty(record.status).toUpperCase()));
      card.appendChild(top);
      card.appendChild(node("div", "record-address", record.wallet_address));
      card.appendChild(node("div", "record-meta", pretty(record.verification_method) + " • Submitted " + date(record.submitted_at)));
      card.addEventListener("click", () => { selectedRecord = record; renderRecords(); renderSelected(); });
      host.appendChild(card);
    });
  }
  function actionButton(id, show, label) {
    const el = $(id);
    el.hidden = !show;
    if (label) el.textContent = label;
    el.disabled = !show;
  }
  function renderSelected() {
    const panel = $("registryActionPanel");
    const record = selectedRecord;
    if (!record) { panel.hidden = true; return; }
    panel.hidden = false;
    $("selectedRecordTitle").textContent = "Version " + record.version_number + " • " + pretty(record.status);
    $("selectedRecordSummary").textContent = "Address: " + record.wallet_address + " | Submitted by: " + record.submitted_by + " | Submitted: " + date(record.submitted_at);
    const p = workspace.permissions || {};
    const actor = currentActor();
    const distinctFromSubmitter = actor && actor !== record.submitted_by;
    const distinctFromVerifier = actor && actor !== record.verified_by;
    const canVerify = record.status === "candidate" && p.can_verify === true && distinctFromSubmitter;
    const canActivate = record.status === "verified" && p.can_activate === true && distinctFromSubmitter && distinctFromVerifier;
    const canReject = ["candidate", "verified"].includes(record.status) && p.can_reject === true;
    const canRetire = record.status === "active" && p.can_retire === true;
    actionButton("verifyButton", canVerify, "Mark independently verified");
    actionButton("activateButton", canActivate, "Activate wallet");
    actionButton("rejectButton", canReject, "Reject candidate");
    actionButton("retireButton", canRetire, "Retire active wallet");
    $("actionEvidenceLabel").hidden = !canVerify;
    $("actionReasonLabel").hidden = !(canVerify || canActivate || canReject || canRetire);
    $("actionPermission").textContent = canVerify || canActivate || canReject || canRetire
      ? "Your assigned role permits at least one action for this version. The database repeats all role, AAL2 and separation-of-duties checks."
      : "No permitted action for this account and version. Submitter, verifier and Governance approver must be separate people where the lifecycle requires it.";
  }
  function renderEvents() {
    const host = $("registryEvents");
    host.replaceChildren();
    const events = Array.isArray(workspace.events) ? workspace.events : [];
    if (!events.length) { host.appendChild(node("div", "empty", "No registry audit events are recorded.")); return; }
    events.forEach(event => {
      const item = node("article", "event-item");
      const top = node("div", "record-top");
      top.appendChild(node("strong", "", pretty(event.event_type)));
      top.appendChild(node("span", "event-date", date(event.created_at)));
      item.appendChild(top);
      item.appendChild(node("p", "", "Version record: " + event.registry_id + " • " + pretty(event.from_status || "new") + " → " + pretty(event.to_status)));
      item.appendChild(node("p", "event-reason", event.reason));
      if (event.evidence_reference) item.appendChild(node("p", "event-reference", "Evidence: " + event.evidence_reference));
      host.appendChild(item);
    });
  }
  async function submitCandidate(event) {
    event.preventDefault();
    if (working) return;
    const args = {
      p_wallet_address: $("walletAddress").value.trim(),
      p_verification_method: $("verificationMethod").value,
      p_evidence_reference: $("candidateEvidence").value.trim(),
      p_evidence_sha256: $("candidateHash").value.trim() || null,
      p_reason: $("candidateReason").value.trim(),
      p_supersedes_registry_id: $("supersedesId").value.trim() || null,
      p_metadata: { source: "admin-global-wallet-registry-ui", contract: "global-receiving-wallet-registry-v1" }
    };
    if (args.p_supersedes_registry_id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(args.p_supersedes_registry_id)) {
      status("Supersedes Registry ID must be a valid UUID.", true); return;
    }
    const completed = await perform("Submitting a new candidate...", "submit_global_receiving_wallet_candidate_v1", args, true);
    if (completed) $("candidateForm").reset();
  }
  async function perform(message, rpcName, args, resetSelection) {
    if (working) return;
    working = true;
    status(message);
    ["submitCandidateButton", "refreshButton", "verifyButton", "activateButton", "rejectButton", "retireButton"].forEach(id => { const el = $(id); if (el) el.disabled = true; });
    try {
      const result = await rpc(rpcName, args);
      if (!result || result.success !== true) fail(result && result.message ? result.message : "Registry action was not confirmed.");
      if (resetSelection) selectedRecord = null;
      status(result.message || "Registry action completed.");
      const data = await rpc("get_global_receiving_wallet_admin_workspace_v1", {});
      if (!data || data.success !== true || data.authorized !== true || data.network !== "mainnet") fail("Registry changed, but the refreshed workspace could not be authorized.");
      workspace = data;
      if (selectedRecord) selectedRecord = (workspace.records || []).find(x => x.id === selectedRecord.id) || null;
      renderAll();
      status(result.message || "Registry action completed. No project financial records were changed.");
      return true;
    } catch (error) {
      console.error("[ALBUKHR REGISTRY ACTION]", error);
      status(error && error.message ? error.message : "Registry action failed.", true);
      return false;
    } finally {
      working = false;
      const p = workspace && workspace.permissions || {};
      buttonText($("refreshButton"), "Refresh", false);
      buttonText($("submitCandidateButton"), "Submit candidate", p.can_submit !== true);
      renderSelected();
    }
  }
  function actionReason() {
    const value = $("actionReason").value.trim();
    if (value.length < 8) { status("Provide a reason of at least 8 characters.", true); return null; }
    return value;
  }
  $("candidateForm").addEventListener("submit", submitCandidate);
  $("refreshButton").addEventListener("click", load);
  $("verifyButton").addEventListener("click", () => {
    if (!selectedRecord) return;
    const reason = actionReason();
    const evidence = $("actionEvidence").value.trim();
    if (!reason || evidence.length < 8) { status("Independent verification evidence reference is required.", true); return; }
    perform("Recording independent wallet verification...", "verify_global_receiving_wallet_candidate_v1", {
      p_registry_id: selectedRecord.id,
      p_verification_reason: reason,
      p_verification_evidence_reference: evidence
    }, false);
  });
  $("activateButton").addEventListener("click", () => {
    if (!selectedRecord) return;
    const reason = actionReason(); if (!reason) return;
    perform("Submitting Governance activation...", "activate_global_receiving_wallet_candidate_v1", {
      p_registry_id: selectedRecord.id, p_activation_reason: reason
    }, false);
  });
  $("rejectButton").addEventListener("click", () => {
    if (!selectedRecord) return;
    const reason = actionReason(); if (!reason) return;
    perform("Recording Governance rejection...", "reject_global_receiving_wallet_candidate_v1", {
      p_registry_id: selectedRecord.id, p_rejection_reason: reason
    }, false);
  });
  $("retireButton").addEventListener("click", () => {
    if (!selectedRecord) return;
    const reason = actionReason(); if (!reason) return;
    perform("Recording Governance retirement...", "retire_global_receiving_wallet_v1", {
      p_registry_id: selectedRecord.id, p_retirement_reason: reason
    }, false);
  });
  $("logoutButton").addEventListener("click", async () => {
    try { await api().signOut(); } finally { window.location.replace(LOGIN_PAGE); }
  });

  async function init() {
    try {
      const env = window.ALBukhrEnvironment;
      if (!env || !env.isKnown() || !env.isMainnet()) fail("Mainnet only. Unknown hosts and Testnet are rejected.");
      client();
      await requireAal2Admin();
      await load();
    } catch (error) {
      console.error("[ALBUKHR REGISTRY INIT]", error);
      status(error && error.message ? error.message : "Security initialization failed.", true);
      $("securityState").textContent = "ACCESS BLOCKED";
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(window, document);
