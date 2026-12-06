(function (w, d) {
  "use strict";

  const API_BASE_URL = "https://albukhr-api.onrender.com";
  const INSPECTION_TIMEOUT_MS = 15000;
  const A = () => w.AlbukhrSupabaseAdminAuth;
  const C = () => w.ALBUKHR_SUPABASE?.client;
  const $ = (id) => d.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
  const n = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  const pi = (value) => n(value).toFixed(3) + " Pi";

  let canFinanceReconcile = false;
  const inspectionInFlight = new Set();

  function msg(message, isError) {
    $("pageStatus").textContent = message || "";
    $("pageStatus").className = "status" + (isError ? " error" : "");
  }

  function reconMsg(message, isError) {
    $("reconciliationStatus").textContent = message || "";
    $("reconciliationStatus").className = "status" + (isError ? " error" : "");
  }

  async function rpc(name, params) {
    const client = C();
    if (!client) throw Error("ALBUKHR Supabase Core is unavailable.");
    const result = await client.schema("albukhr_security").rpc(name, params || {});
    if (result.error) throw result.error;
    return result.data;
  }

  async function load() {
    const button = $("refreshButton");
    button.disabled = true;
    try {
      const data = await rpc("get_withdrawal_review_queue", {});
      const rows = Array.isArray(data) ? data : [];
      $("recordCount").textContent = rows.length;
      $("requests").innerHTML = rows.map(card).join("");
      rows.forEach(bind);
      msg(rows.length ? "Withdrawal review queue ready." : "No pending or approved withdrawals.");
    } catch (error) {
      msg(error.message || "Unable to load withdrawal queue.", true);
    } finally {
      button.disabled = false;
    }

    if (canFinanceReconcile) await loadReconciliation();
  }

  function payoutAttemptBlocksReview(row) {
    // Fail closed if the server-side safety field is absent. Never infer safety
    // from a missing field or from what the browser happens to display.
    return typeof row.manual_payment_blocked !== "boolean" || row.manual_payment_blocked === true;
  }

  function lockReason(row) {
    if (typeof row.manual_payment_blocked !== "boolean") {
      return "Database safety flags are unavailable. Keep this request locked until the coordinated database state is verified.";
    }
    if (row.a2u_uncertain_outcome) {
      return "Pi payment creation or blockchain submission has an uncertain outcome. Do not retry or change this request until reconciliation is complete.";
    }
    if (row.a2u_external_payment_present) {
      return "A Pi payment ID or transaction ID is already recorded. Reconciliation is required before any further action.";
    }
    if (String(row.a2u_attempt_status || "") === "processing") {
      return "An A2U worker owns or may have recently owned this request. Reconciliation is required.";
    }
    if (String(row.a2u_attempt_status || "") === "completed") {
      return "The A2U attempt is marked completed while the request remains in this queue. Reconciliation is required.";
    }
    return "The database has blocked this request because an A2U payout attempt exists.";
  }

  function card(row) {
    const status = String(row.status || "").toLowerCase();
    const total = n(row.requested_amount) + n(row.fee_amount);
    const blocked = payoutAttemptBlocksReview(row);
    let actions = "";

    if (blocked) {
      actions = `
        <div class="payout-lock" role="alert">
          <b>REVIEW ACTIONS LOCKED</b>
          <span>${esc(lockReason(row))}</span>
          <span>Attempt: ${esc(row.a2u_attempt_status || "unknown")} · Payment ID recorded: ${row.a2u_external_payment_present ? "yes" : "no"} · Uncertain outcome: ${row.a2u_uncertain_outcome ? "yes" : "no"}</span>
        </div>`;
    } else if (status === "approved") {
      actions = `
        <div class="payout-lock" role="status">
          <b>APPROVED — PAYOUT NOT ENABLED</b>
          <span>Mainnet A2U payouts are disabled in the current API release. Manual payment and Mark as Paid are not supported. Do not send Pi outside the approved system workflow.</span>
        </div>`;
    } else if (status === "pending") {
      actions = `
        <label>Review reason<textarea data-reason placeholder="Reason for approval or rejection"></textarea></label>
        <div class="card-actions">
          <button data-approve>Approve</button>
          <button data-reject class="danger">Reject</button>
        </div>`;
    } else {
      actions = `<div class="payout-lock" role="status"><b>NO ACTION AVAILABLE</b><span>This request is not in a reviewable state.</span></div>`;
    }

    return `
      <article class="card" data-id="${esc(row.withdrawal_id)}">
        <div class="card-head">
          <div>
            <h3>${esc(row.project_code)} • ${esc(String(row.withdrawal_type).toUpperCase())}</h3>
            <div class="meta">Request ${esc(row.withdrawal_id)} • ${esc(row.pi_uid)} • ${esc(status.toUpperCase())}</div>
          </div>
          <span class="badge">${esc(status.toUpperCase())}</span>
        </div>
        <div class="grid">
          <div class="field"><span>Receive</span><b>${pi(row.requested_amount)}</b></div>
          <div class="field"><span>Fee</span><b>${pi(row.fee_amount)}</b></div>
          <div class="field"><span>Total deduction</span><b>${pi(total)}</b></div>
          <div class="field"><span>Wallet receive</span><b>${pi(row.net_amount)}</b></div>
          <div class="field"><span>Stake</span><b>${pi(row.stake_amount)}</b></div>
          <div class="field"><span>Unlock</span><b>${esc(row.unlock_at || "")}</b></div>
        </div>
        <div class="wallet"><span>Wallet</span><b>${esc(row.wallet_address)}</b></div>
        ${actions}
      </article>`;
  }

  function bind(row) {
    const box = d.querySelector(`[data-id="${CSS.escape(String(row.withdrawal_id))}"]`);
    if (!box) return;

    const reason = () => box.querySelector("[data-reason]")?.value.trim() || "";
    const approve = box.querySelector("[data-approve]");
    const reject = box.querySelector("[data-reject]");

    if (approve) {
      approve.onclick = async () => {
        if (!confirm("Approve this withdrawal request? Approval does not send Pi. Mainnet A2U is disabled and manual payout is not available here.")) return;
        await decide(row.withdrawal_id, "approve", reason());
      };
    }

    if (reject) {
      reject.onclick = async () => {
        if (!reason()) {
          msg("Rejection reason is required.", true);
          return;
        }
        if (!confirm("Reject this withdrawal request?")) return;
        await decide(row.withdrawal_id, "reject", reason());
      };
    }
  }

  async function loadReconciliation() {
    const refresh = $("refreshReconciliationButton");
    if (!refresh) return;
    refresh.disabled = true;

    try {
      const data = await rpc("get_a2u_reconciliation_queue", { p_limit: 50 });
      const rows = Array.isArray(data) ? data : [];
      $("reconciliationRequests").innerHTML = rows.map(reconciliationCard).join("");
      rows.forEach(bindReconciliation);
      reconMsg(rows.length
        ? `${rows.length} record(s) require reconciliation review. Inspection is read-only and cannot release a payout.`
        : "No A2U reconciliation mismatches were returned.");
    } catch (error) {
      $("reconciliationRequests").innerHTML = "";
      reconMsg("Read-only reconciliation queue is unavailable. Do not infer that a payout is safe.", true);
    } finally {
      refresh.disabled = false;
    }
  }

  function reconciliationCard(row) {
    const flags = [
      row.payment_creation_started_at ? `Creation intent: ${esc(row.payment_creation_started_at)}` : "",
      row.submission_started_at ? `Submission intent: ${esc(row.submission_started_at)}` : "",
      row.lease_until ? `Lease: ${esc(row.lease_until)}` : ""
    ].filter(Boolean).join(" · ");

    return `
      <article class="card recon-card" data-recon-id="${esc(row.withdrawal_id)}">
        <div class="card-head">
          <div>
            <h3>${esc(row.project_code)} • ${esc(String(row.withdrawal_type || "").toUpperCase())}</h3>
            <div class="meta">Request ${esc(row.withdrawal_id)} • Request status ${esc(row.withdrawal_status)} • Attempt ${esc(row.attempt_id)}</div>
          </div>
          <span class="badge danger-badge">RECONCILE</span>
        </div>
        <div class="grid">
          <div class="field"><span>Reason</span><b>${esc(row.reconciliation_reason)}</b></div>
          <div class="field"><span>Attempt status / count</span><b>${esc(row.attempt_status)} / ${esc(row.attempt_count)}</b></div>
          <div class="field"><span>Amount to wallet</span><b>${pi(row.net_amount)}</b></div>
          <div class="field"><span>Pi payment ID</span><b>${esc(row.payment_id || "Not recorded")}</b></div>
          <div class="field"><span>Attempt TXID</span><b>${esc(row.attempt_txid || "Not recorded")}</b></div>
          <div class="field"><span>Request TXID</span><b>${esc(row.withdrawal_txid || "Not recorded")}</b></div>
        </div>
        <div class="wallet"><span>Wallet</span><b>${esc(row.wallet_address)}</b></div>
        <div class="meta">${flags || "No creation/submission marker recorded."}</div>
        ${row.last_error ? `<div class="error-detail"><b>Last worker error (sanitized field)</b><p>${esc(row.last_error)}</p></div>` : ""}
        <div class="payout-lock" role="alert">
          <b>NO PAYOUT ACTIONS HERE</b>
          <span>Do not manually pay or change this request. Inspection checks Pi's authoritative payment records and records an audit event; it does not settle or release a payout.</span>
        </div>
        <div class="inspection-controls">
          <button type="button" class="inspect-button" data-inspect-pi>Inspect Pi Payment Evidence</button>
          <div class="inspection-output" data-inspection-output role="status" aria-live="polite"></div>
        </div>
      </article>`;
  }

  function bindReconciliation(row) {
    if (!canFinanceReconcile) return;
    const box = d.querySelector(`[data-recon-id="${CSS.escape(String(row.withdrawal_id))}"]`);
    const button = box?.querySelector("[data-inspect-pi]");
    const output = box?.querySelector("[data-inspection-output]");
    if (!button || !output) return;

    button.onclick = async () => {
      if (!confirm("Inspect this withdrawal against Pi's authoritative payment records? This performs read-only inspection and writes an audit event. It will not send, complete, mark paid or release Pi.")) return;
      await inspectPiPayment(row.withdrawal_id, button, output);
    };
  }

  function inspectionErrorMessage(status, code) {
    if (status === 401) return "Your Admin session is missing or expired. Sign in again, then retry the inspection.";
    if (status === 403 && code === "AAL2_REQUIRED") return "AAL2 verification is required. Complete MFA verification before inspecting this request.";
    if (status === 403) return "The server did not authorize this inspection. It requires an active Super Admin or Finance Admin with AAL2.";
    if (code === "RECONCILIATION_AUDIT_WRITE_FAILED") return "Inspection could not be released because the Finance audit event could not be recorded. Check the audit log before retrying.";
    if (status === 404) return "The Mainnet withdrawal request was not found. Refresh the reconciliation queue.";
    if (status >= 500) return "The trusted Pi reconciliation service could not complete this inspection. No payout action was taken.";
    return "The Pi reconciliation inspection request was rejected. No payout action was taken.";
  }

  async function inspectPiPayment(withdrawalRequestId, button, output) {
    const id = String(withdrawalRequestId || "").trim();
    if (!id || inspectionInFlight.has(id)) return;

    const client = C();
    if (!client?.auth?.getSession) {
      output.innerHTML = `<div class="inspection-error">Admin Supabase session is unavailable. No inspection was sent.</div>`;
      return;
    }

    inspectionInFlight.add(id);
    button.disabled = true;
    button.textContent = "Inspecting Pi records…";
    output.innerHTML = `<div class="inspection-pending">Connecting to the trusted Mainnet reconciliation service. No payout action will be performed.</div>`;

    let timeoutId = null;
    const controller = typeof AbortController === "function" ? new AbortController() : null;

    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw Error("Could not retrieve the current Admin session.");
      const token = String(data?.session?.access_token || "").trim();
      if (!token) throw Error("No active Supabase access token is available. Sign in again.");

      if (controller) timeoutId = w.setTimeout(() => controller.abort(), INSPECTION_TIMEOUT_MS);
      const response = await w.fetch(`${API_BASE_URL}/api/a2u/reconcile-inspect`, {
        method: "POST",
        mode: "cors",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({ withdrawal_request_id: id }),
        ...(controller ? { signal: controller.signal } : {})
      });

      let payload = null;
      try { payload = await response.json(); } catch { /* handled as an unavailable response */ }

      if (!response.ok || payload?.success !== true || !payload?.data) {
        const code = String(payload?.code || "");
        throw Object.assign(new Error(inspectionErrorMessage(response.status, code)), {
          safeMessage: inspectionErrorMessage(response.status, code)
        });
      }

      output.innerHTML = renderInspection(payload.data);
      reconMsg("Pi reconciliation inspection completed and its audit event was recorded.");
    } catch (error) {
      const message = error?.name === "AbortError"
        ? "Pi reconciliation inspection timed out. The outcome is unknown; do not infer that no Pi payment occurred. Check the audit log before retrying."
        : error?.safeMessage || (String(error?.message || "").includes("fetch")
          ? "Could not reach the trusted Mainnet reconciliation service. Verify the Admin-to-API connection; no payout action was taken."
          : error?.message || "Pi reconciliation inspection failed. No payout action was taken.");
      output.innerHTML = `<div class="inspection-error">${esc(message)}</div>`;
    } finally {
      if (timeoutId !== null) w.clearTimeout(timeoutId);
      inspectionInFlight.delete(id);
      button.disabled = false;
      button.textContent = "Inspect Pi Payment Evidence";
    }
  }

  function displayValue(value) {
    if (value === true) return "Yes";
    if (value === false) return "No";
    if (value === null || value === undefined || value === "") return "Not available";
    return String(value);
  }

  function renderInspection(result) {
    const evidence = result.evidence && typeof result.evidence === "object" ? result.evidence : null;
    const state = result.database_state && typeof result.database_state === "object" ? result.database_state : {};
    const classification = String(result.classification || "UNCLASSIFIED");
    const fields = evidence ? [
      ["Payment ID matches", evidence.payment_id ? "Present" : "Missing"],
      ["Pioneer UID matches", displayValue(evidence.pi_uid_matches)],
      ["Amount matches", displayValue(evidence.amount_matches)],
      ["Memo matches", displayValue(evidence.memo_matches)],
      ["Payment direction", evidence.direction],
      ["Pi network", evidence.network],
      ["Withdrawal metadata matches", displayValue(evidence.metadata_request_id_matches)],
      ["Mainnet metadata matches", displayValue(evidence.metadata_network_matches)],
      ["Developer approved", displayValue(evidence.developer_approved)],
      ["Transaction verified", displayValue(evidence.transaction_verified)],
      ["Developer completed", displayValue(evidence.developer_completed)],
      ["Cancelled", displayValue(evidence.cancelled || evidence.user_cancelled)],
      ["Recipient wallet matches stored wallet", displayValue(evidence.recipient_wallet_matches_stored)],
      ["Transaction ID", evidence.transaction_id]
    ] : [];

    const stateFields = [
      ["Withdrawal status", state.withdrawal_status],
      ["Attempt status", state.attempt_status],
      ["Attempt count", state.attempt_count],
      ["Payout attempt exists", state.attempt_present],
      ["Creation intent recorded", state.creation_intent_recorded],
      ["Submission intent recorded", state.submission_intent_recorded]
    ].filter(([, value]) => value !== undefined);

    const candidates = Array.isArray(result.candidate_payment_ids) && result.candidate_payment_ids.length
      ? `<p><b>Candidate Pi payment IDs:</b> ${esc(result.candidate_payment_ids.join(", "))}</p>` : "";
    const contradictions = Array.isArray(evidence?.contradictions) && evidence.contradictions.length
      ? `<p class="inspection-error"><b>Evidence contradictions:</b> ${esc(evidence.contradictions.join(", "))}</p>` : "";
    const rows = fields.map(([label, value]) => `<div class="inspection-field"><span>${esc(label)}</span><b>${esc(displayValue(value))}</b></div>`).join("");
    const stateRows = stateFields.map(([label, value]) => `<div class="inspection-field"><span>${esc(label)}</span><b>${esc(displayValue(value))}</b></div>`).join("");
    const hash = result.evidence_sha256 ? `<p class="inspection-hash"><b>Evidence SHA-256:</b> ${esc(result.evidence_sha256)}</p>` : "";
    const observed = result.observed_at ? `<p class="meta">Inspected at ${esc(result.observed_at)}</p>` : "";

    return `
      <section class="inspection-result" aria-label="Pi reconciliation inspection result">
        <div class="inspection-result-head">
          <b>INSPECTION RESULT</b>
          <span>${esc(classification.replace(/_/g, " "))}</span>
        </div>
        ${result.note ? `<p>${esc(result.note)}</p>` : ""}
        ${candidates}
        ${stateRows ? `<h4>Database state</h4><div class="inspection-grid">${stateRows}</div>` : ""}
        ${rows ? `<h4>Pi payment evidence</h4><div class="inspection-grid">${rows}</div>` : ""}
        ${contradictions}
        ${result.pi_lookup_code ? `<p class="meta">Pi lookup status: ${esc(result.pi_lookup_code)}</p>` : ""}
        ${hash}
        ${observed}
        <div class="inspection-safety"><b>PAYMENT ACTIONS REMAIN DISABLED</b><span>This result does not authorize manual payment, Mark as Paid, A2U completion or payout release. A confirmed Pi transaction still requires the separately governed resolution process.</span></div>
      </section>`;
  }

  async function decide(id, decision, reason) {
    msg(decision === "approve" ? "Approving withdrawal..." : "Rejecting withdrawal...");
    try {
      const result = await rpc("review_withdrawal_request", {
        p_withdrawal_id: id,
        p_decision: decision,
        p_reason: reason || null
      });
      if (!result?.success) throw Error("Server did not confirm the review.");
      msg(decision === "approve"
        ? "Withdrawal approved. No payment was initiated. Mainnet A2U remains disabled."
        : "Withdrawal rejected.");
      await load();
    } catch (error) {
      msg(error.message || "Withdrawal review failed.", true);
    }
  }

  async function init() {
    try {
      const environment = w.ALBukhrEnvironment;
      if (
        !environment ||
        typeof environment.isKnown !== "function" ||
        typeof environment.isMainnet !== "function" ||
        !environment.isKnown() ||
        !environment.isMainnet()
      ) {
        throw Error("ALBUKHR Admin is Mainnet only.");
      }

      await A().init();
      const admin = await A().requireAdmin({ redirect: false });
      if (!admin) {
        w.location.replace("admin-login.html");
        return;
      }

      const mfa = await A().ensureMfa();
      $("mfaStatus").textContent = mfa.verified ? "AAL2 VERIFIED" : "NOT VERIFIED";
      const roles = admin.roles || [];
      const authorized = roles.includes("super_admin") || roles.includes("finance_admin") || roles.includes("approval_admin");
      canFinanceReconcile = roles.includes("super_admin") || roles.includes("finance_admin");

      $("authorization").textContent = authorized ? "AUTHORIZED" : "DENIED";
      $("securityState").textContent = mfa.verified ? "Authenticated • AAL2" : "MFA verification required";
      if (!authorized) {
        $("deniedPanel").classList.remove("hidden");
        return;
      }

      $("workspace").classList.remove("hidden");
      if (canFinanceReconcile) $("reconciliationPanel").classList.remove("hidden");
      $("refreshButton").onclick = load;
      if (canFinanceReconcile) $("refreshReconciliationButton").onclick = loadReconciliation;
      await load();
      $("logoutButton").onclick = async () => {
        try {
          await A().signOut();
        } finally {
          w.location.replace("admin-login.html");
        }
      };
    } catch (error) {
      msg(error.message || "Security initialization failed.", true);
      $("securityState").textContent = "Security check failed";
    }
  }

  d.readyState === "loading"
    ? d.addEventListener("DOMContentLoaded", init)
    : init();
})(window, document);
