(function (window, document) {
  "use strict";

  const SCHEMA = "albukhr_security";
  const WORKSPACE_RPC = "get_core_treasury_configuration_workspace_v1";
  const CONFIGURE_RPC = "configure_core_project_treasury_from_registry_v1";
  const LOGIN_PAGE = "admin-login.html";
  const MFA_PAGE = "admin-mfa.html";
  const $ = (id) => document.getElementById(id);

  let adminContext = null;
  let workspace = null;
  let projects = [];
  let busy = false;
  let canConfigure = false;

  function fail(message) {
    throw new Error(String(message || "Core Treasury authorization failed."));
  }

  function setStatus(message, isError) {
    const node = $("pageStatus");
    if (!node) return;
    node.textContent = String(message || "");
    node.className = "status" + (isError ? " error" : "");
  }

  function authApi() {
    if (!window.AlbukhrSupabaseAdminAuth) fail("ALBUKHR Admin Auth Core is unavailable.");
    return window.AlbukhrSupabaseAdminAuth;
  }

  function mainnetClient() {
    const environment = window.ALBukhrEnvironment;
    if (!environment || typeof environment.isKnown !== "function" || !environment.isKnown() || !environment.isMainnet()) {
      fail("Core Treasury is available only on the configured ALBUKHR Mainnet Admin host.");
    }
    const core = window.ALBUKHR_SUPABASE;
    if (!core || !core.client || String(core.environment || "").toLowerCase() !== "mainnet" || String(core.network || "").toLowerCase() !== "mainnet") {
      fail("Authoritative Mainnet Supabase Core is unavailable or has the wrong network.");
    }
    return core.client;
  }

  async function requireAal2Admin() {
    const api = authApi();
    await api.init();
    const admin = await api.requireAdmin({ redirect: false, preserveSessionOnContextError: true });
    if (!admin) {
      window.location.replace(LOGIN_PAGE);
      fail("An active Mainnet Admin session is required.");
    }
    if (admin.is_admin !== true || String(admin.status || "").toLowerCase() !== "active") {
      fail("An active ALBUKHR Admin account is required.");
    }

    const mfa = await api.ensureMfa();
    if (!mfa || mfa.verified !== true) {
      window.location.replace(MFA_PAGE);
      fail("Complete MFA verification before opening Core Treasury.");
    }

    const assurance = await mainnetClient().auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (String(assurance.data && assurance.data.currentLevel || "").toLowerCase() !== "aal2") {
      window.location.replace(MFA_PAGE);
      fail("A server-verified AAL2 session is required.");
    }

    const refreshed = typeof api.refreshAdminContext === "function" ? await api.refreshAdminContext() : admin;
    if (!refreshed || refreshed.is_admin !== true || String(refreshed.status || "").toLowerCase() !== "active") {
      fail("The Mainnet security layer no longer recognizes this account as an active Admin.");
    }
    adminContext = refreshed;
    const roles = Array.isArray(refreshed.roles) ? refreshed.roles.map((role) => String(role).toLowerCase()) : [];
    const canView = roles.includes("super_admin") || roles.includes("finance_admin") || roles.includes("approval_admin");
    if (!canView) fail("Core Treasury access requires Super Admin, Finance Admin or Approval Admin authority.");
    canConfigure = roles.includes("super_admin") || roles.includes("finance_admin");
    return refreshed;
  }

  async function rpc(name, params) {
    const result = await mainnetClient().schema(SCHEMA).rpc(name, params || {});
    if (result.error) throw result.error;
    return result.data;
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function formatPi(value) {
    if (value === null || value === undefined || value === "") return "Not configured";
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value);
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 }).format(number) + " π";
  }

  function formatCount(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? new Intl.NumberFormat().format(number) : "0";
  }

  function formatDate(value) {
    if (!value) return "Not recorded";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleString();
  }

  function pretty(value) {
    return String(value || "not recorded").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function statusPill(label, state) {
    const pill = node("span", "state-pill " + (state || "pending"), label);
    return pill;
  }

  function addMetric(host, label, value, detail) {
    const box = node("div", "metric");
    box.appendChild(node("span", "metric-label", label));
    box.appendChild(node("b", "metric-value", value));
    if (detail) box.appendChild(node("small", "metric-detail", detail));
    host.appendChild(box);
  }

  function renderWalletState(wallet) {
    const available = wallet && wallet.available === true && String(wallet.status || "").toLowerCase() === "active" && wallet.wallet_address;
    const heading = $("walletHeading");
    const text = $("walletText");
    const badge = $("walletBadge");
    const addressWrap = $("walletAddressWrap");

    addressWrap.hidden = true;
    $("walletAddress").textContent = "";
    $("walletVersion").textContent = "";

    if (available) {
      heading.textContent = "Global receiving wallet active and verified";
      text.textContent = wallet.message || "New Core treasury configurations will use this address as their common receiving destination.";
      badge.textContent = "ACTIVE";
      badge.className = "state-pill ready";
      addressWrap.hidden = false;
      $("walletAddress").textContent = wallet.wallet_address;
      $("walletVersion").textContent = "Registry version " + String(wallet.version_number || "—") + " • Verified " + formatDate(wallet.verified_at) + " • Activated " + formatDate(wallet.activated_at);
      return;
    }

    const status = String(wallet && wallet.status || "not_registered").toLowerCase();
    heading.textContent = status === "verified" ? "Wallet verified — Governance activation pending" : "No active Global Receiving Wallet";
    text.textContent = wallet && wallet.message ? wallet.message : "A verified and Governance-activated Mainnet wallet is required before Core treasury configuration can be saved.";
    badge.textContent = pretty(status).toUpperCase();
    badge.className = "state-pill pending";
  }

  function readinessLine(label, ready, note) {
    const line = node("div", "readiness-line");
    line.appendChild(statusPill(ready ? "READY" : "BLOCKED", ready ? "ready" : "blocked"));
    const copy = node("div", "readiness-copy");
    copy.appendChild(node("b", "", label));
    if (note) copy.appendChild(node("small", "", note));
    line.appendChild(copy);
    return line;
  }

  function renderConfigurationForm(project, walletAvailable) {
    const wrapper = node("form", "configuration-form");
    const label = node("label", "form-field");
    label.appendChild(node("span", "", "Required liquidity target (π)"));
    const required = node("input", "");
    required.type = "number";
    required.min = "0.000000001";
    required.step = "0.000000001";
    required.inputMode = "decimal";
    required.required = true;
    required.value = project.required_liquidity == null ? "" : String(project.required_liquidity);
    required.disabled = !walletAvailable || !canConfigure || !["approved", "active"].includes(String(project.project_status || "").toLowerCase());
    required.setAttribute("aria-label", "Required liquidity target in Pi");
    label.appendChild(required);
    wrapper.appendChild(label);

    const reasonLabel = node("label", "form-field");
    reasonLabel.appendChild(node("span", "", "Configuration reason"));
    const reason = node("textarea", "");
    reason.rows = 2;
    reason.maxLength = 1000;
    reason.placeholder = "Explain why the required liquidity target is being set or changed.";
    reason.disabled = required.disabled;
    reasonLabel.appendChild(reason);
    wrapper.appendChild(reasonLabel);

    const actionRow = node("div", "form-actions");
    const button = node("button", "primary-button", "Save treasury configuration");
    button.type = "submit";
    button.disabled = required.disabled;
    actionRow.appendChild(button);
    wrapper.appendChild(actionRow);

    const hint = !canConfigure
      ? "Read-only access. Super Admin or Finance Admin is required to configure the target."
      : !walletAvailable
        ? "Locked until the Global Receiving Wallet is independently verified and Governance-activated."
        : !["approved", "active"].includes(String(project.project_status || "").toLowerCase())
          ? "Only APPROVED or ACTIVE Core Projects can be configured."
          : "The active global receiving address is resolved server-side. No project-specific wallet can be entered here.";
    wrapper.appendChild(node("small", "form-hint", hint));

    wrapper.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (required.disabled || busy) return;
      const target = Number(required.value);
      if (!Number.isFinite(target) || target <= 0) {
        setStatus("Enter a positive required liquidity target.", true);
        required.focus();
        return;
      }
      if (!window.confirm("Save the required liquidity target for " + project.name + " using the active Global Receiving Wallet? This does not transfer Pi, settle a payment or activate the project.")) return;

      button.disabled = true;
      button.textContent = "Saving...";
      setStatus("Submitting Core treasury configuration to the Mainnet security RPC...");
      try {
        const result = await rpc(CONFIGURE_RPC, {
          p_project_id: project.project_id,
          p_required_liquidity: target,
          p_reason: reason.value.trim() || null
        });
        if (!result || result.success !== true || result.network !== "mainnet") {
          fail(result && result.message ? result.message : "The server did not confirm Core treasury configuration.");
        }
        setStatus("Core treasury target saved for " + String(result.project_code || project.project_code) + ". No Pi was transferred and the project was not activated.");
        await loadWorkspace({ preserveStatus: true });
      } catch (error) {
        console.error("[ALBUKHR CORE TREASURY] Configuration failed:", error);
        setStatus(error && error.message ? error.message : "Core treasury configuration failed.", true);
      } finally {
        button.disabled = required.disabled;
        button.textContent = "Save treasury configuration";
      }
    });

    return wrapper;
  }

  function renderProject(project, walletAvailable) {
    const card = node("article", "project-card");
    card.dataset.projectId = String(project.project_id || "");

    const heading = node("div", "project-heading");
    const titleGroup = node("div", "project-title-group");
    titleGroup.appendChild(node("span", "slot-label", "CORE SLOT " + project.core_slot + " • MAINNET"));
    titleGroup.appendChild(node("h3", "", project.name || "Unnamed Core Project"));
    titleGroup.appendChild(node("p", "project-code", project.project_code || ""));
    heading.appendChild(titleGroup);
    heading.appendChild(statusPill(pretty(project.project_status).toUpperCase(), String(project.project_status || "").toLowerCase() === "active" ? "ready" : "pending"));
    card.appendChild(heading);

    const metrics = node("div", "metrics-grid");
    addMetric(metrics, "Treasury adapter", project.treasury_configured ? pretty(project.treasury_status) : "NOT CONFIGURED", "Project-scoped treasury record");
    addMetric(metrics, "Required liquidity", formatPi(project.required_liquidity));
    addMetric(metrics, "Verified adapter balance", formatPi(project.verified_liquidity_adapter), "Not a global-wallet or custody balance");
    addMetric(metrics, "Active published Core terms", formatCount(project.active_published_core_term_count), Array.isArray(project.active_published_core_term_durations) ? project.active_published_core_term_durations.join(", ") + " days" : "");
    addMetric(metrics, "Liquidity payment records", formatCount(project.liquidity_payment_count));
    addMetric(metrics, "Isolated ledger entries", formatCount(project.ledger_transaction_count), "Latest entry: " + formatDate(project.latest_ledger_entry_at));
    card.appendChild(metrics);

    const walletNote = node("div", "wallet-alignment" + (project.treasury_wallet_matches_global ? " aligned" : " not-aligned"));
    walletNote.appendChild(node("b", "", "Receiving-wallet alignment"));
    walletNote.appendChild(node("span", "", project.treasury_wallet_matches_global
      ? "This project treasury adapter matches the active global receiving wallet."
      : project.treasury_configured
        ? "The existing project treasury adapter is not aligned with the active global wallet. Review legacy records before changing it."
        : "No project-specific wallet will be entered. The active global receiver will be supplied by the database when available."));
    card.appendChild(walletNote);

    const readiness = node("div", "readiness-grid");
    readiness.appendChild(readinessLine("Global wallet and treasury alignment", project.treasury_ready === true, project.treasury_ready ? "Treasury uses the verified active global receiver." : "Global receiving wallet, project treasury configuration or wallet alignment is incomplete."));
    readiness.appendChild(readinessLine("Liquidity requirement", project.liquidity_ready === true, project.liquidity_ready ? "Verified project adapter balance meets the configured target." : "Verified project adapter balance is below the required target."));
    readiness.appendChild(readinessLine("Staking terms", project.staking_terms_ready === true, project.staking_terms_ready ? "At least one allowed-duration published Core term is effective." : "No effective published Core term from the approved duration catalogue is available."));
    readiness.appendChild(readinessLine("Activation prerequisites", project.activation_ready === true, project.activation_ready ? "The database reports the current Core activation prerequisites as ready." : "Project activation remains subject to the separate Core Lifecycle gate."));
    card.appendChild(readiness);

    const blockers = Array.isArray(project.readiness_blockers) ? project.readiness_blockers : [];
    if (blockers.length) {
      const blockerBox = node("div", "blocker-box");
      blockerBox.appendChild(node("b", "", "Outstanding readiness items"));
      const list = node("ul", "");
      blockers.forEach((blocker) => list.appendChild(node("li", "", pretty(blocker))));
      blockerBox.appendChild(list);
      card.appendChild(blockerBox);
    }

    const configSection = node("section", "configuration-section");
    configSection.appendChild(node("h4", "", "Treasury target configuration"));
    configSection.appendChild(node("p", "section-copy", "The project keeps its own required-liquidity target and ledger. The receiving address is shared and is never independently typed per project."));
    configSection.appendChild(renderConfigurationForm(project, walletAvailable));
    card.appendChild(configSection);
    return card;
  }

  function renderSummary() {
    const configured = projects.filter((project) => project.treasury_configured === true).length;
    const liquidityReady = projects.filter((project) => project.liquidity_ready === true).length;
    const activationReady = projects.filter((project) => project.activation_ready === true).length;
    $("coreProjectCount").textContent = formatCount(projects.length);
    $("configuredCount").textContent = formatCount(configured);
    $("liquidityReadyCount").textContent = formatCount(liquidityReady);
    $("activationReadyCount").textContent = formatCount(activationReady);
  }

  async function loadWorkspace(options) {
    if (busy) return;
    busy = true;
    const settings = options || {};
    const refreshButton = $("refreshButton");
    refreshButton.disabled = true;
    refreshButton.textContent = "Refreshing...";
    if (!settings.preserveStatus) setStatus("Loading Core treasury readiness and global receiving-wallet status...");

    try {
      await requireAal2Admin();
      const data = await rpc(WORKSPACE_RPC, {});
      if (!data || data.success !== true || data.authorized !== true || data.read_only !== true || data.network !== "mainnet") {
        fail(data && data.message ? data.message : "The trusted Core Treasury RPC did not confirm an authorized read-only Mainnet workspace.");
      }
      workspace = data;
      projects = Array.isArray(data.projects) ? data.projects : [];
      if (projects.length !== 7) {
        fail("The Core Treasury workspace did not return the expected seven Mainnet Core Project slots.");
      }
      const wallet = data.global_receiving_wallet || {};
      const walletAvailable = wallet.available === true && String(wallet.status || "").toLowerCase() === "active" && Boolean(wallet.wallet_address);
      renderWalletState(wallet);
      renderSummary();
      const host = $("projects");
      host.replaceChildren();
      projects.forEach((project) => host.appendChild(renderProject(project, walletAvailable)));
      $("securityState").textContent = "MAINNET • AAL2 VERIFIED";
      if (!settings.preserveStatus) {
        setStatus("Authorized Core Treasury readiness workspace loaded. No treasury records or financial balances were changed.");
      }
    } catch (error) {
      console.error("[ALBUKHR CORE TREASURY] Workspace load failed:", error);
      $("securityState").textContent = "ACCESS BLOCKED";
      $("projects").replaceChildren(node("div", "empty-state", "Core Treasury workspace unavailable. Confirm Mainnet Admin access and AAL2 before refreshing."));
      setStatus(error && error.message ? error.message : "Core Treasury workspace could not be loaded.", true);
    } finally {
      busy = false;
      refreshButton.disabled = false;
      refreshButton.textContent = "Refresh";
    }
  }

  async function init() {
    try {
      await requireAal2Admin();
      $("refreshButton").disabled = false;
      await loadWorkspace();
    } catch (error) {
      console.error("[ALBUKHR CORE TREASURY] Initialization failed:", error);
      $("securityState").textContent = "SECURITY CHECK FAILED";
      setStatus(error && error.message ? error.message : "Core Treasury security initialization failed.", true);
    }
  }

  $("refreshButton").addEventListener("click", () => loadWorkspace());
  $("logoutButton").addEventListener("click", async () => {
    $("logoutButton").disabled = true;
    try {
      await authApi().signOut();
    } finally {
      window.location.replace(LOGIN_PAGE);
    }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(window, document);
