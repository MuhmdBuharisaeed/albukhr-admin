(function (w, d) {
  "use strict";

  const API_BASE_URL = "https://albukhr-api.onrender.com";
  const PROBE_TIMEOUT_MS = 12000;
  const PROBE_ID = "cors-preflight-probe";
  const $ = (id) => d.getElementById(id);

  function setText(id, value, error) {
    const element = $(id);
    if (!element) return;
    element.textContent = value || "";
    element.className = error ? "status error" : "status";
  }

  function showResult(title, detail, success) {
    const box = $("probeResult");
    box.textContent = `${title}\n${detail}`;
    box.className = success ? "status" : "status error";
    box.style.padding = "12px";
    box.style.border = "1px solid var(--line)";
    box.style.borderRadius = "10px";
    box.style.whiteSpace = "pre-wrap";
  }

  async function initialize() {
    const runButton = $("runProbeButton");
    try {
      const environment = w.ALBukhrEnvironment;
      if (
        !environment ||
        typeof environment.isKnown !== "function" ||
        typeof environment.isMainnet !== "function" ||
        !environment.isKnown() ||
        !environment.isMainnet()
      ) {
        throw Error("This diagnostic is restricted to the configured Mainnet Admin.");
      }

      const auth = w.AlbukhrSupabaseAdminAuth;
      if (!auth || typeof auth.init !== "function") {
        throw Error("ALBUKHR Admin authentication module is unavailable.");
      }

      await auth.init();
      const admin = await auth.requireAdmin({ redirect: false });
      if (!admin) {
        w.location.replace("admin-login.html");
        return;
      }

      const mfa = await auth.ensureMfa();
      if (!mfa || mfa.verified !== true) {
        throw Error("AAL2 verification is required before running this check.");
      }

      const roles = Array.isArray(admin.roles) ? admin.roles : [];
      const allowed = roles.includes("super_admin") || roles.includes("finance_admin");
      if (!allowed) {
        throw Error("This diagnostic is restricted to Super Admin and Finance Admin.");
      }

      const client = w.ALBUKHR_SUPABASE?.client;
      if (!client?.auth?.getSession) {
        throw Error("The Mainnet Supabase Auth client is unavailable.");
      }

      setText("authStatus", "Mainnet Admin session verified. AAL2 verified.");
      $("roleStatus").textContent = "Authorized diagnostic role: Super Admin / Finance Admin.";
      $("securityState").textContent = "Authenticated • Mainnet • AAL2";
      runButton.disabled = false;

      runButton.onclick = async () => {
        runButton.disabled = true;
        runButton.textContent = "Testing Admin-to-API connection...";
        showResult("Probe running", "A single request with an intentionally invalid ID is being sent. No real withdrawal is being inspected.", true);

        let timer = null;
        const controller = typeof AbortController === "function" ? new AbortController() : null;

        try {
          const sessionResult = await client.auth.getSession();
          if (sessionResult.error) throw Error("Could not retrieve the current Admin session.");
          const token = String(sessionResult.data?.session?.access_token || "").trim();
          if (!token) throw Error("The Admin session has no access token. Sign in again.");

          if (controller) timer = w.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

          const response = await w.fetch(`${API_BASE_URL}/api/a2u/reconcile-inspect`, {
            method: "POST",
            mode: "cors",
            credentials: "omit",
            headers: {
              "Authorization": `Bearer ${token}`,
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({ withdrawal_request_id: PROBE_ID }),
            ...(controller ? { signal: controller.signal } : {})
          });

          let payload = null;
          try { payload = await response.json(); } catch { /* preserve status even if body is not JSON */ }

          if (response.status === 400 && payload?.code === "WITHDRAWAL_ID_INVALID") {
            showResult(
              "PASS — CORS and API connection are working",
              "The browser completed the cross-origin request and received the expected 400 / WITHDRAWAL_ID_INVALID response. The API rejected the intentionally invalid ID before looking up any withdrawal or calling Pi.",
              true
            );
          } else if (response.status === 401 || response.status === 403) {
            showResult(
              "CORS transport reached the API; authorization needs review",
              `HTTP ${response.status} · ${String(payload?.code || "AUTHORIZATION_RESPONSE")}\nThe browser received an API response, so CORS transport succeeded. Do not use this as a successful inspector authorization test.`,
              false
            );
          } else {
            showResult(
              "API responded, but the diagnostic result was unexpected",
              `HTTP ${response.status} · ${String(payload?.code || "NO_ERROR_CODE")}\nNo real withdrawal ID was sent and no Pi payment action was requested.`,
              false
            );
          }
        } catch (error) {
          const message = error?.name === "AbortError"
            ? "The request timed out. This does not establish whether CORS or the API is at fault."
            : String(error?.message || "The browser could not complete the request.");
          showResult(
            "NOT VERIFIED — browser could not read the API response",
            `${message}\nPossible causes include CORS rejection, network/DNS failure, or API unavailability. No real withdrawal ID was used.`,
            false
          );
        } finally {
          if (timer !== null) w.clearTimeout(timer);
          runButton.disabled = false;
          runButton.textContent = "Run safe API connection check";
        }
      };

      $("logoutButton").onclick = async () => {
        try {
          await auth.signOut();
        } finally {
          w.location.replace("admin-login.html");
        }
      };
    } catch (error) {
      setText("authStatus", error?.message || "Security initialization failed.", true);
      $("securityState").textContent = "Security check failed";
      runButton.disabled = true;
    }
  }

  d.readyState === "loading"
    ? d.addEventListener("DOMContentLoaded", initialize)
    : initialize();
})(window, document);
