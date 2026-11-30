(function (window, document) {
  "use strict";

  const LOGIN_PAGE = "admin-login.html";
  const MFA_PAGE = "admin-mfa.html";
  const RPC_NAME = "get_global_treasury_workspace_v1";
  const $ = (id) => document.getElementById(id);

  let workspaceData = null;
  let projects = [];
  let selectedProjectId = null;
  let busy = false;

  function fail(message) {
    throw new Error(String(message || "Global Treasury authorization failed."));
  }

  function status(message, isError) {
    const node = $("pageStatus");
    node.textContent = message || "";
    node.className = "status" + (isError ? " error" : "");
  }

  function authApi() {
    if (!window.AlbukhrSupabaseAdminAuth) fail("ALBUKHR Admin Auth is unavailable.");
    return window.AlbukhrSupabaseAdminAuth;
  }

  function mainnetClient() {
    const environment = window.ALBukhrEnvironment;
    if (!environment || typeof environment.isKnown !== "function" || !environment.isKnown() || !environment.isMainnet()) {
      fail("Global Treasury is available only on the configured ALBUKHR Mainnet Admin host.");
    }

    const core = window.ALBUKHR_SUPABASE;
    if (!core || !core.client || String(core.environment || "").toLowerCase() !== "mainnet" || String(core.network || "").toLowerCase() !== "mainnet") {
      fail("The authoritative Mainnet Supabase Core is unavailable or has the wrong network.");
    }
    return core.client;
  }

  async function requireAal2Admin() {
    const api = authApi();
    await api.init();
    const admin = await api.requireAdmin({ redirect: false });
    if (!admin) {
      window.location.replace(LOGIN_PAGE);
      fail("An active Mainnet Admin session is required.");
    }
    if (admin.is_admin !== true || admin.status !== "active") {
      fail("An active Mainnet Admin account is required.");
    }
    if (admin.mfa_required !== true) {
      fail("Global Treasury requires mandatory MFA on the Admin account.");
    }

    const mfa = await api.ensureMfa();
    const assurance = await mainnetClient().auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (!mfa || mfa.required !== true || mfa.verified !== true || !assurance.data || assurance.data.currentLevel !== "aal2") {
      window.location.replace(MFA_PAGE);
      fail("Complete MFA verification to AAL2 before opening Global Treasury.");
    }

    const refreshed = await api.refreshAdminContext();
    if (!refreshed || refreshed.is_admin !== true || refreshed.status !== "active") {
      fail("The Mainnet security layer no longer recognizes this account as an active Admin.");
    }
    return refreshed;
  }

  async function loadWorkspace() {
    if (busy) return;
    busy = true;
    setButtonBusy($("refreshButton"), true, "Refreshing...");
    status("Loading authorized Mainnet projects and isolated ledger summaries...");
    try {
      await requireAal2Admin();
      const result = await mainnetClient().schema("albukhr_security").rpc(RPC_NAME, {});
      if (result.error) throw result.error;
      const data = result.data;
      if (!data || data.success !== true || data.authorized !== true || data.read_only !== true || data.network !== "mainnet") {
        fail(data && data.message ? data.message : "The trusted RPC did not confirm an authorized read-only Mainnet workspace.");
      }

      workspaceData = data;
      projects = Array.isArray(data.projects) ? data.projects : [];
      renderSummary(data);
      renderWalletState(data.global_receiving_wallet || {});
      enableFilters(true);
      renderDirectory();
      if (selectedProjectId && projects.some((item) => item.project && item.project.project_id === selectedProjectId)) {
        renderProjectDetail(projects.find((item) => item.project.project_id === selectedProjectId));
      } else if (projects.length) {
        selectedProjectId = projects[0].project.project_id;
        renderDirectory();
        renderProjectDetail(projects[0]);
      } else {
        selectedProjectId = null;
        renderDetailPlaceholder("No authorized projects", "No approved or active Mainnet projects are visible within this Admin account's financial-control scope.");
      }
      status("Read-only Mainnet Global Treasury workspace loaded. No financial records were changed.");
    } catch (error) {
      console.error("[ALBUKHR GLOBAL TREASURY]", error);
      status(error && error.message ? error.message : "Global Treasury could not be loaded.", true);
      $("securityState").textContent = "ACCESS BLOCKED";
      renderDetailPlaceholder("Workspace unavailable", "The server did not return a valid authorized Mainnet workspace. Refresh after confirming the Admin session and migration status.");
    } finally {
      busy = false;
      setButtonBusy($("refreshButton"), false);
    }
  }

  function setButtonBusy(button, isBusy, busyText) {
    if (!button) return;
    if (isBusy) {
      button.dataset.originalText = button.textContent;
      button.disabled = true;
      if (busyText) button.textContent = busyText;
    } else {
      button.disabled = false;
      if (button.dataset.originalText) button.textContent = button.dataset.originalText;
      delete button.dataset.originalText;
    }
  }

  function enableFilters(enabled) {
    $("refreshButton").disabled = !enabled;
    $("typeFilter").disabled = !enabled;
    $("projectSearch").disabled = !enabled;
  }

  function make(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined && value !== null) node.textContent = String(value);
    return node;
  }

  function formatNumber(value, maximumFractionDigits) {
    if (value === null || value === undefined || value === "") return "Not recorded";
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value);
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: maximumFractionDigits === undefined ? 4 : maximumFractionDigits }).format(number);
  }

  function formatPi(value) {
    return value === null || value === undefined || value === "" ? "Not recorded" : formatNumber(value, 7) + " PI";
  }

  function formatDate(value) {
    if (!value) return "Not recorded";
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "Not recorded" : parsed.toLocaleString();
  }

  function pretty(value) {
    return String(value || "Not recorded").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function renderSummary(data) {
    const summary = data.summary || {};
    $("totalProjects").textContent = formatNumber(summary.project_count || 0, 0);
    $("projectTypes").textContent = [summary.core_project_count || 0, summary.internal_project_count || 0, summary.external_project_count || 0].join(" / ");
    $("paymentCount").textContent = formatNumber(summary.legacy_liquidity_payment_count || 0, 0);
    $("custodyCount").textContent = formatNumber(summary.global_custody_account_count || 0, 0);
    $("securityState").textContent = "MAINNET • AAL2 VERIFIED";
  }

  function renderWalletState(wallet) {
    const address = wallet.wallet_address;
    const state = String(wallet.status || "").toLowerCase();
    const pill = document.querySelector(".state-pill");
    const heading = $("walletStateHeading");
    const text = $("walletStateText");
    heading.className = "";
    pill.className = "state-pill pending";

    if (state === "active" && address) {
      heading.textContent = "Global receiving wallet active";
      text.textContent = address;
      heading.className = "good";
      pill.textContent = "ACTIVE";
      pill.className = "state-pill active";
    } else if (state === "candidate") {
      heading.textContent = "Candidate awaiting independent verification";
      text.textContent = wallet.message || "A candidate address is recorded, but is not approved for payment routing.";
      pill.textContent = "CANDIDATE";
    } else if (state === "verified") {
      heading.textContent = "Verified — Governance activation pending";
      text.textContent = wallet.message || "Independent verification is complete; Governance activation is still required.";
      pill.textContent = "VERIFIED";
    } else if (state === "rejected") {
      heading.textContent = "Latest wallet candidate rejected";
      text.textContent = wallet.message || "A new candidate version is required.";
      pill.textContent = "REJECTED";
    } else if (state === "retired") {
      heading.textContent = "Latest wallet version retired";
      text.textContent = wallet.message || "A new verified and approved version is required.";
      pill.textContent = "RETIRED";
    } else {
      heading.textContent = "No active Global Receiving Wallet";
      text.textContent = wallet.message || "No Mainnet receiving-wallet candidate has been registered.";
      pill.textContent = "NOT ACTIVE";
    }
  }

  function projectMatches(entry) {
    const project = entry.project || {};
    const type = $("typeFilter").value;
    const query = $("projectSearch").value.trim().toLowerCase();
    if (type !== "all" && project.project_type !== type) return false;
    if (!query) return true;
    return [project.project_name, project.project_code, project.project_type].some((part) => String(part || "").toLowerCase().includes(query));
  }

  function renderDirectory() {
    const host = $("projectList");
    host.replaceChildren();
    const filtered = projects.filter(projectMatches);
    $("emptyResults").hidden = filtered.length !== 0;

    filtered.forEach((entry) => {
      const project = entry.project || {};
      const adapter = entry.adapter || {};
      const button = make("button", "project-item");
      button.type = "button";
      button.setAttribute("aria-pressed", String(project.project_id === selectedProjectId));
      const top = make("div", "project-item-top");
      top.appendChild(make("strong", "", project.project_name || "Unnamed project"));
      top.appendChild(make("span", "type-tag", pretty(project.project_type)));
      button.appendChild(top);
      button.appendChild(make("span", "project-meta", (project.project_code || "No project code") + " • " + String(project.status || "unknown").toUpperCase() + " • MAINNET"));
      const adapterStatus = adapter.configuration_exists === true ? "Treasury configuration present" : adapter.funding_plan_count !== undefined ? (adapter.approved_funding_plan_count || 0) + " approved funding plans" : "Treasury configuration not present";
      button.appendChild(make("span", "project-meta", adapterStatus));
      button.addEventListener("click", () => {
        selectedProjectId = project.project_id;
        renderDirectory();
        renderProjectDetail(entry);
      });
      host.appendChild(button);
    });
  }

  function renderDetailPlaceholder(title, description) {
    const host = $("projectDetail");
    host.replaceChildren();
    const placeholder = make("div", "detail-placeholder");
    placeholder.appendChild(make("span", "placeholder-icon", "◎"));
    placeholder.appendChild(make("h2", "", title));
    placeholder.appendChild(make("p", "", description));
    host.appendChild(placeholder);
  }

  function addFact(host, label, value, note) {
    const fact = make("div", "fact");
    fact.appendChild(make("span", "", label));
    fact.appendChild(make("b", "", value === null || value === undefined || value === "" ? "Not recorded" : value));
    if (note) fact.appendChild(make("small", "", note));
    host.appendChild(fact);
  }

  function addSection(host, title) {
    const section = make("section", "detail-section");
    section.appendChild(make("h3", "", title));
    host.appendChild(section);
    return section;
  }

  function renderProjectDetail(entry) {
    const project = entry.project || {};
    const adapter = entry.adapter || {};
    const custody = entry.custody || {};
    const host = $("projectDetail");
    host.replaceChildren();

    const head = make("div", "detail-head");
    const titleWrap = make("div", "");
    titleWrap.appendChild(make("h2", "", project.project_name || "Unnamed project"));
    titleWrap.appendChild(make("p", "", (project.project_code || "No project code") + " • " + pretty(project.project_type) + " • " + String(project.status || "UNKNOWN").toUpperCase() + " • MAINNET"));
    head.appendChild(titleWrap);
    head.appendChild(make("span", "status-tag " + (project.status === "active" ? "active" : ""), String(project.status || "UNKNOWN").toUpperCase()));
    host.appendChild(head);

    const adapterSection = addSection(host, "Project treasury adapter");
    const facts = make("div", "fact-grid");
    addFact(facts, "Adapter", pretty(adapter.adapter_code));
    addFact(facts, "Ledger configured", adapter.configuration_exists === true ? "Yes" : adapter.configuration_exists === false ? "No" : "External funding-plan adapter");
    if (adapter.treasury_wallet !== undefined) addFact(facts, "Current adapter wallet", adapter.treasury_wallet || "Not configured", "Legacy project-specific configuration. Global wallet alignment is not yet applied.");
    if (adapter.required_liquidity_pi !== undefined) addFact(facts, "Required liquidity", formatPi(adapter.required_liquidity_pi));
    if (adapter.verified_liquidity_pi !== undefined) addFact(facts, "Legacy verified liquidity", formatPi(adapter.verified_liquidity_pi), "Adapter summary only; not independently verified custody balance.");
    if (adapter.treasury_status !== undefined) addFact(facts, "Adapter status", pretty(adapter.treasury_status));
    if (adapter.ledger_transaction_count !== undefined) addFact(facts, "Ledger transactions", formatNumber(adapter.ledger_transaction_count, 0));
    if (adapter.latest_legacy_ledger_balance_after_pi !== undefined) addFact(facts, "Latest legacy balance_after", formatPi(adapter.latest_legacy_ledger_balance_after_pi), "Not a chain balance, free balance or reserve-eligible amount.");
    if (adapter.latest_ledger_entry_at !== undefined) addFact(facts, "Latest ledger entry", formatDate(adapter.latest_ledger_entry_at));
    if (adapter.liquidity_payment_count !== undefined) addFact(facts, "Liquidity payment records", formatNumber(adapter.liquidity_payment_count, 0));
    if (adapter.verified_liquidity_payment_count !== undefined) addFact(facts, "Verified liquidity payment records", formatNumber(adapter.verified_liquidity_payment_count, 0));
    if (adapter.latest_liquidity_payment_at !== undefined) addFact(facts, "Latest liquidity payment", formatDate(adapter.latest_liquidity_payment_at));
    if (adapter.funding_plan_count !== undefined) addFact(facts, "External funding plans", formatNumber(adapter.funding_plan_count, 0));
    if (adapter.approved_funding_plan_count !== undefined) addFact(facts, "Approved funding plans", formatNumber(adapter.approved_funding_plan_count, 0));
    adapterSection.appendChild(facts);
    adapterSection.appendChild(make("div", "adapter-note", adapter.balance_semantics || "The adapter summary is not a consolidated cross-project balance."));

    if (Array.isArray(adapter.latest_funding_plans) && adapter.latest_funding_plans.length) {
      const plansSection = addSection(host, "Latest External funding plans");
      const list = make("div", "fund-list");
      adapter.latest_funding_plans.forEach((plan) => {
        const card = make("article", "fund-card");
        const top = make("div", "fund-card-head");
        top.appendChild(make("strong", "", "Version " + (plan.version_number || "—") + " • " + pretty(plan.funding_model)));
        top.appendChild(make("span", "status-tag", String(plan.status || "UNKNOWN").toUpperCase()));
        card.appendChild(top);
        card.appendChild(make("p", "", pretty(plan.funding_purpose) + " • Updated " + formatDate(plan.updated_at)));
        const mini = make("div", "mini-facts");
        addMini(mini, "Approved capital", formatPi(plan.approved_capital_requirement));
        addMini(mini, "Required reserve", formatPi(plan.required_reserve));
        addMini(mini, "Approved at", formatDate(plan.approved_at));
        card.appendChild(mini);
        list.appendChild(card);
      });
      plansSection.appendChild(list);
    }

    const custodySection = addSection(host, "Dedicated project custody");
    const custodyFacts = make("div", "fact-grid");
    addFact(custodyFacts, "Custody accounts", formatNumber(custody.account_count || 0, 0));
    addFact(custodyFacts, "Verified custody accounts", formatNumber(custody.verified_account_count || 0, 0));
    addFact(custodyFacts, "Verified Reward Reserve accounts", formatNumber(custody.verified_reward_reserve_account_count || 0, 0));
    addFact(custodyFacts, "Verified WLR accounts", formatNumber(custody.verified_wlr_account_count || 0, 0));
    custodySection.appendChild(custodyFacts);

    const accounts = Array.isArray(custody.accounts) ? custody.accounts : [];
    if (accounts.length) {
      const list = make("div", "fund-list");
      accounts.forEach((account) => list.appendChild(renderCustodyAccount(account)));
      custodySection.appendChild(list);
    } else {
      custodySection.appendChild(make("div", "empty", "No Global Custody accounts are registered for this project."));
    }

    if (project.project_type === "external") {
      renderExternalCustody(host, entry.external_custody);
    }

    const boundary = make("div", "boundary-callout warning");
    boundary.textContent = "Isolation rule: this project's values remain within its own adapter and custody scope. This workspace intentionally does not calculate a combined project balance or treat the shared receiving wallet as a reserve account.";
    host.appendChild(boundary);
  }

  function addMini(host, label, value) {
    const item = make("div", "");
    item.appendChild(make("span", "", label));
    item.appendChild(make("b", "", value));
    host.appendChild(item);
  }

  function renderCustodyAccount(account) {
    const card = make("article", "fund-card");
    const head = make("div", "fund-card-head");
    head.appendChild(make("strong", "", pretty(account.fund_class) + " • " + (account.account_reference || "No account reference")));
    const verified = account.verified === true;
    head.appendChild(make("span", "status-tag " + (verified ? "active" : ""), verified ? "VERIFIED" : "NOT VERIFIED"));
    card.appendChild(head);
    card.appendChild(make("p", "", pretty(account.custody_model) + " • " + (account.custody_provider || "Provider not recorded") + " • Version " + (account.version_number || "—")));
    if (account.public_account_address) card.appendChild(make("p", "", "Public address: " + account.public_account_address));
    const snapshot = account.latest_snapshot;
    if (snapshot) {
      const mini = make("div", "mini-facts");
      addMini(mini, "Total snapshot", formatPi(snapshot.total_balance));
      addMini(mini, "Available", formatPi(snapshot.available_balance));
      addMini(mini, "Frozen", formatPi(snapshot.frozen_balance));
      addMini(mini, "Encumbered", formatPi(snapshot.encumbered_balance));
      addMini(mini, "Observed", formatDate(snapshot.source_observed_at));
      addMini(mini, "Digest", snapshot.digest_valid === true ? "Valid" : "Not validated");
      card.appendChild(mini);
    } else {
      card.appendChild(make("p", "", "No balance snapshot is recorded for this account."));
    }
    return card;
  }

  function renderExternalCustody(host, external) {
    const section = addSection(host, "External Global Custody linkage");
    if (!external) {
      section.appendChild(make("div", "empty", "No converted External custody profile is available."));
      return;
    }
    const profile = external.profile || {};
    const readiness = external.readiness || {};
    const facts = make("div", "fact-grid");
    addFact(facts, "Custody profile", profile.status || "Not found");
    addFact(facts, "Profile version", profile.version_number || "Not recorded");
    addFact(facts, "Readiness", readiness.status || profile.readiness_status || "Not assessed");
    addFact(facts, "Ready", readiness.ready === true ? "Yes" : "No");
    section.appendChild(facts);
    const links = Array.isArray(external.linked_accounts) ? external.linked_accounts : [];
    section.appendChild(make("p", "adapter-note", "Linked Global Custody accounts: " + links.length + ". External custody remains attached to this External application's converted Mainnet project; it is not merged into Core or Internal custody."));
    if (Array.isArray(readiness.blockers) && readiness.blockers.length) {
      const list = make("ul", "blocker-list");
      readiness.blockers.forEach((blocker) => list.appendChild(make("li", "", typeof blocker === "string" ? blocker : JSON.stringify(blocker))));
      section.appendChild(list);
    }
  }

  async function init() {
    try {
      const environment = window.ALBukhrEnvironment;
      if (!environment || !environment.isKnown() || !environment.isMainnet()) {
        fail("Global Treasury is Mainnet-only. Unknown hosts and Testnet are rejected.");
      }
      mainnetClient();
      await requireAal2Admin();
      enableFilters(false);
      await loadWorkspace();
    } catch (error) {
      console.error("[ALBUKHR GLOBAL TREASURY INIT]", error);
      status(error && error.message ? error.message : "Security initialization failed.", true);
      $("securityState").textContent = "ACCESS BLOCKED";
    }
  }

  $("refreshButton").addEventListener("click", loadWorkspace);
  $("typeFilter").addEventListener("change", renderDirectory);
  $("projectSearch").addEventListener("input", renderDirectory);
  $("logoutButton").addEventListener("click", async () => {
    try {
      await authApi().signOut();
    } finally {
      window.location.replace(LOGIN_PAGE);
    }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(window, document);
