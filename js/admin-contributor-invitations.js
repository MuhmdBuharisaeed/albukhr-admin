(function (window, document) {
  "use strict";

  const LOGIN_PAGE = "admin-login.html";
  const MFA_PAGE = "admin-mfa.html";
  const ONBOARDING_URL = "https://app.albukhr.com/contributor-onboarding.html";
  const RPC_CREATE = "create_contributor_invitation";
  const RPC_LIST = "get_active_contributor_invitations";
  const RPC_REVOKE = "revoke_contributor_invitation";
  const $ = (id) => document.getElementById(id);

  let adminContext = null;
  let initialized = false;

  function fail(message) {
    throw new Error(String(message || "ALBUKHR Contributor invitation security check failed."));
  }

  function setStatus(message, isError = false) {
    const node = $("pageStatus");
    if (!node) return;
    node.textContent = message || "";
    node.classList.toggle("error", Boolean(isError));
  }

  function assertMainnet() {
    const environment = window.ALBukhrEnvironment;
    if (!environment?.isKnown?.() || !environment.isMainnet?.()) {
      fail("Contributor Invitations are available only on ALBUKHR MAINNET.");
    }
  }

  function adminAuth() {
    if (!window.AlbukhrSupabaseAdminAuth) {
      fail("ALBUKHR Supabase Admin Auth is unavailable.");
    }
    return window.AlbukhrSupabaseAdminAuth;
  }

  function supabaseClient() {
    assertMainnet();
    const core = window.ALBUKHR_SUPABASE;
    if (!core?.client) fail("ALBUKHR Mainnet Supabase Core is unavailable.");
    if (String(core.environment).toLowerCase() !== "mainnet" || String(core.network).toLowerCase() !== "mainnet") {
      fail("Contributor Invitations require an ALBUKHR Mainnet Supabase session.");
    }
    return core.client;
  }

  function roles() {
    return Array.isArray(adminContext?.roles)
      ? adminContext.roles.map((role) => String(role || "").trim().toLowerCase())
      : [];
  }

  function normalizeEmail(value) {
    const email = String(value ?? "").trim().toLowerCase();
    if (!email || email.length > 254 || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) {
      fail("Enter a valid applicant email address (maximum 254 characters).");
    }
    return email;
  }

  function expirationHours(value) {
    const hours = Number(value);
    if (![24, 72, 168, 720].includes(hours)) fail("Select a valid invitation expiration period.");
    return hours;
  }

  function normalizeUuid(value) {
    const id = String(value || "").trim();
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      ? id
      : null;
  }

  function formatDate(value) {
    if (!value) return "Not recorded";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleString();
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text ?? "");
    return node;
  }

  async function ensureFreshSuperAdminAal2() {
    const auth = adminAuth();
    const mfa = await auth.ensureMfa();
    if (!mfa?.verified) {
      window.location.replace(MFA_PAGE);
      fail("AAL2 MFA verification is required.");
    }

    const client = supabaseClient();
    const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (assurance.data?.currentLevel !== "aal2") {
      window.location.replace(MFA_PAGE);
      fail("The current admin session does not have AAL2 assurance.");
    }

    adminContext = await auth.refreshAdminContext();
    if (!adminContext?.is_admin || String(adminContext.status || "").toLowerCase() !== "active") {
      fail("Admin authorization is not active.");
    }
    if (!roles().includes("super_admin")) {
      fail("Only an active Super Admin can manage Contributor invitations.");
    }
  }

  async function rpc(name, params) {
    await ensureFreshSuperAdminAal2();
    const result = await supabaseClient().schema("albukhr_security").rpc(name, params || {});
    if (result.error) throw result.error;
    return result.data;
  }

  function clearToken() {
    const input = $("invitationLink");
    const panel = $("tokenPanel");
    if (input) input.value = "";
    panel?.classList.add("hidden");
  }

  function showToken(rawToken) {
    if (typeof rawToken !== "string" || !/^albukhr_contributor_[0-9a-f]{64}$/.test(rawToken)) {
      fail("The database did not return a valid one-time Contributor invitation token.");
    }
    const url = new URL(ONBOARDING_URL);
    url.searchParams.set("token", rawToken);
    $("invitationLink").value = url.toString();
    $("tokenPanel").classList.remove("hidden");
  }

  function renderInvitation(record) {
    const card = element("article", "invitation-record");
    const main = element("div", "invitation-main");
    main.appendChild(element("strong", "", record.invited_email || "Email not supplied"));
    const created = formatDate(record.created_at);
    const expires = formatDate(record.expires_at);
    main.appendChild(element("small", "", `Created: ${created} · Expires: ${expires}`));

    const state = element("span", "record-status", "ACTIVE");
    const revoke = element("button", "danger-button", "Revoke invitation");
    revoke.type = "button";
    revoke.dataset.invitationId = normalizeUuid(record.id || record.invitation_id) || "";
    revoke.addEventListener("click", revokeInvitation);

    if (!revoke.dataset.invitationId) {
      revoke.disabled = true;
      revoke.title = "Invitation identifier is missing from the server response.";
    }

    card.append(main, state, revoke);
    return card;
  }

  function renderInvitations(records) {
    const rows = Array.isArray(records) ? records : [];
    const host = $("records");
    const empty = $("emptyState");
    $("activeCount").textContent = String(rows.length);
    host.replaceChildren();
    empty.classList.toggle("hidden", rows.length > 0);

    rows.slice().sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .forEach((record) => host.appendChild(renderInvitation(record)));
  }

  async function loadInvitations() {
    const data = await rpc(RPC_LIST);
    if (!data?.success || !data?.authorized || !Array.isArray(data.records)) {
      fail(data?.message || "Active Contributor invitations could not be loaded.");
    }
    renderInvitations(data.records);
  }

  async function createInvitation(email, hours) {
    return rpc(RPC_CREATE, {
      p_invited_email: email,
      p_expires_in_hours: hours
    });
  }

  async function submitInvitation(event) {
    event.preventDefault();
    const button = $("inviteButton");
    const form = $("inviteForm");
    if (!form.reportValidity()) return;

    try {
      const email = normalizeEmail($("inviteEmail").value);
      const hours = expirationHours($("expiresHours").value);
      button.disabled = true;
      clearToken();
      setStatus("Creating a secure one-time Contributor invitation…");

      const result = await createInvitation(email, hours);
      if (!result?.success || !result?.authorized || !result?.invitation_token) {
        fail(result?.message || "Contributor invitation creation was not confirmed.");
      }

      // Display the token immediately. It is never written to local/session storage.
      showToken(result.invitation_token);
      form.reset();
      $("expiresHours").value = "168";

      let refreshWarning = "";
      try {
        await loadInvitations();
      } catch (refreshError) {
        console.error("Invitation created but active list refresh failed:", refreshError);
        refreshWarning = " The invitation was created, but the active list could not refresh; copy the link now and refresh the list later.";
      }

      setStatus((result.message || "Contributor invitation created successfully.") + refreshWarning);
      $("tokenPanel").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      console.error(error);
      setStatus(error?.message || "Contributor invitation creation failed.", true);
    } finally {
      button.disabled = false;
    }
  }

  async function revokeInvitation(event) {
    const button = event.currentTarget;
    const invitationId = normalizeUuid(button?.dataset?.invitationId);
    if (!invitationId) {
      setStatus("Invitation identifier is invalid. Refresh the list and try again.", true);
      return;
    }
    if (!window.confirm("Revoke this active Contributor invitation?\n\nThe database record will remain for audit, but the invitation link will no longer work.")) return;

    try {
      button.disabled = true;
      button.textContent = "Revoking…";
      setStatus("Revoking Contributor invitation…");
      const result = await rpc(RPC_REVOKE, {
        p_invitation_id: invitationId,
        p_revoke_reason: "Revoked by Super Admin from Contributor Invitations workspace."
      });
      if (!result?.success || !result?.authorized) {
        fail(result?.message || "Contributor invitation revocation was not confirmed.");
      }
      await loadInvitations();
      setStatus(result.message || "Contributor invitation revoked successfully.");
    } catch (error) {
      console.error(error);
      setStatus(error?.message || "Contributor invitation revocation failed.", true);
      button.disabled = false;
      button.textContent = "Revoke invitation";
    }
  }

  async function initialize() {
    if (initialized) return;
    try {
      assertMainnet();
      const auth = adminAuth();
      await auth.init();
      adminContext = await auth.requireAdmin({ redirect: false });
      if (!adminContext) {
        window.location.replace(LOGIN_PAGE);
        return;
      }
      await ensureFreshSuperAdminAal2();

      $("authorization").textContent = "AUTHORIZED";
      $("securityState").textContent = "AUTHENTICATED · AAL2";
      $("securityLevel").textContent = "AAL2 VERIFIED";
      $("createPanel").classList.remove("hidden");
      $("recordsPanel").classList.remove("hidden");

      await loadInvitations();
      setStatus("Contributor invitation workspace ready. Direct email-bound invitations are available for screened recipients.");
      initialized = true;
    } catch (error) {
      console.error(error);
      $("authorization").textContent = "DENIED";
      $("securityState").textContent = "SECURITY VERIFICATION FAILED";
      $("securityLevel").textContent = "RESTRICTED";
      $("deniedPanel").classList.remove("hidden");
      setStatus(error?.message || "Contributor invitation authorization failed.", true);
    }
  }

  $("inviteForm")?.addEventListener("submit", submitInvitation);
  $("copyLinkButton")?.addEventListener("click", async () => {
    const value = $("invitationLink")?.value || "";
    if (!value) {
      setStatus("There is no invitation link to copy.", true);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Invitation link copied. Deliver it only to the intended recipient.");
    } catch (error) {
      console.error(error);
      const input = $("invitationLink");
      input.focus();
      input.select();
      setStatus("Automatic copy was blocked. The link is selected; use your device's Copy command.", true);
    }
  });

  $("clearTokenButton")?.addEventListener("click", () => {
    clearToken();
    setStatus("The invitation token has been cleared from this screen. It cannot be retrieved again.");
  });

  $("refreshButton")?.addEventListener("click", async () => {
    const button = $("refreshButton");
    try {
      button.disabled = true;
      await loadInvitations();
      setStatus("Active Contributor invitations refreshed.");
    } catch (error) {
      console.error(error);
      setStatus(error?.message || "Invitation list refresh failed.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("logoutButton")?.addEventListener("click", async () => {
    try {
      await adminAuth().signOut();
    } finally {
      window.location.replace(LOGIN_PAGE);
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})(window, document);
