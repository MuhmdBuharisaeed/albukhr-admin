(function (w, d) {
  "use strict";

  const A = () => w.AlbukhrSupabaseAdminAuth;
  const C = () => w.ALBUKHR_SUPABASE?.client;
  const $ = (id) => d.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
  const n = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  const pi = (value) => n(value).toFixed(3) + " Pi";

  let canFinanceReconcile = false;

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
      reconMsg(rows.length
        ? `${rows.length} record(s) require reconciliation review. No action in this panel can release a payout.`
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
      <article class="card recon-card">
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
          <span>Reconcile this request against Pi's authoritative payment record from the trusted server side. An absent TXID or a failed worker status alone is not proof that no payment occurred.</span>
        </div>
      </article>`;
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
