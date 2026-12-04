(function (window, document) {
  "use strict";

  const LOGIN = "admin-login.html";
  const MFA = "admin-mfa.html";
  const ONBOARDING = "https://app.albukhr.com/contributor-onboarding.html";
  const $ = (id) => document.getElementById(id);
  let adminContext = null;
  let records = [];
  let initialized = false;

  function fail(message) { throw new Error(String(message || "Contributor application security check failed.")); }
  function status(message, error) {
    const node = $("pageStatus");
    if (!node) return;
    node.textContent = message || "";
    node.classList.toggle("error", Boolean(error));
  }
  function assertMainnet() {
    const env = window.ALBukhrEnvironment;
    if (!env?.isKnown?.() || !env.isMainnet?.()) fail("Contributor Applications are available only on ALBUKHR MAINNET.");
  }
  function auth() {
    if (!window.AlbukhrSupabaseAdminAuth) fail("ALBUKHR Supabase Admin Auth is unavailable.");
    return window.AlbukhrSupabaseAdminAuth;
  }
  function client() {
    assertMainnet();
    const core = window.ALBUKHR_SUPABASE;
    if (!core?.client) fail("ALBUKHR Mainnet Supabase Core is unavailable.");
    if (String(core.environment).toLowerCase() !== "mainnet" || String(core.network).toLowerCase() !== "mainnet") {
      fail("A Mainnet Supabase session is required.");
    }
    return core.client;
  }
  function roleList() {
    return Array.isArray(adminContext?.roles) ? adminContext.roles.map((v) => String(v || "").toLowerCase()) : [];
  }
  async function freshAal2() {
    const a = auth();
    const mfa = await a.ensureMfa();
    if (!mfa?.verified) { location.replace(MFA); fail("AAL2 MFA verification is required."); }
    const assurance = await client().auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (assurance.data?.currentLevel !== "aal2") { location.replace(MFA); fail("Current admin session is not AAL2."); }
    adminContext = await a.refreshAdminContext();
    if (!adminContext?.is_admin || String(adminContext.status || "").toLowerCase() !== "active") fail("Admin authorization is not active.");
    if (!roleList().includes("super_admin")) fail("Only Super Admin can review Contributor applications.");
  }
  async function rpc(name, params) {
    await freshAal2();
    const result = await client().schema("albukhr_security").rpc(name, params || {});
    if (result.error) throw result.error;
    return result.data;
  }
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text ?? "");
    return node;
  }
  function addMeta(host, label, value) {
    const row = element("div", "record-meta");
    const strong = element("strong", "", `${label}: `);
    row.append(strong, document.createTextNode(String(value ?? "Not provided")));
    host.appendChild(row);
  }
  function displayDate(value) {
    if (!value) return "Not recorded";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "Not recorded" : d.toLocaleString();
  }

  function renderApplicantProfile(record, host) {
    const profile = element("section", "applicant-profile");
    profile.append(element("h4", "", "Applicant contact and residential location"));
    addMeta(profile, "International phone (E.164)", record.phone_number || "Not provided in legacy application");
    addMeta(profile, "Country", record.country);
    addMeta(profile, "State / Province / Region", record.state_region || "Not provided in legacy application");
    addMeta(profile, "Local Government / District / County", record.local_government_district || "Not provided in legacy application");
    addMeta(profile, "City / Town", record.city_town || "Not provided in legacy application");
    addMeta(profile, "Area / Neighborhood", record.area_neighborhood || "Not provided in legacy application");
    host.appendChild(profile);
  }

  function renderWalletMigrationReview(record, host) {
    const migrationStatus = String(record.wallet_migration_status || "pending").toLowerCase();
    const panel = element("section", "wallet-migration-review");
    panel.append(element("h4", "", "Pi Mainnet wallet migration review"));
    addMeta(panel, "Applicant-supplied public wallet", record.pi_wallet_address || "Not provided");
    addMeta(panel, "Migration status", migrationStatus.toUpperCase());
    if (migrationStatus === "verified") {
      addMeta(panel, "Verified at", displayDate(record.wallet_migration_verified_at));
      addMeta(panel, "Evidence reference", record.wallet_migration_evidence_reference || "Not recorded");
      if (record.wallet_migration_notes) addMeta(panel, "Admin verification note", record.wallet_migration_notes);
      panel.append(element("p", "warning-note", "The wallet address was supplied by the applicant. Verification is an Admin decision; the same wallet must be returned by Pi during invitation onboarding."));
      host.appendChild(panel);
      return;
    }

    panel.append(element("p", "warning-note", "Do not mark this wallet verified from the address text alone. Check the applicant's Pi Mainnet migration using the approved ALBUKHR review procedure and record the evidence reference."));
    const evidenceLabel = element("label", "", "Migration evidence reference (required to verify)");
    const evidence = element("input");
    evidence.type = "text";
    evidence.maxLength = 1000;
    evidence.autocomplete = "off";
    evidence.placeholder = "Reference / verification record / approved evidence ID";
    evidence.value = record.wallet_migration_evidence_reference || "";
    evidenceLabel.appendChild(evidence);
    panel.appendChild(evidenceLabel);

    const noteLabel = element("label", "", "Private migration review note");
    const note = element("textarea");
    note.rows = 2;
    note.maxLength = 2000;
    note.placeholder = "Record what was checked. Do not paste private keys or recovery phrases.";
    note.value = record.wallet_migration_notes || "";
    noteLabel.appendChild(note);
    panel.appendChild(noteLabel);

    const actions = element("div", "review-actions");
    const verify = element("button", "save-review", "Verify Mainnet Migration");
    verify.addEventListener("click", async () => {
      const reference = evidence.value.trim();
      if (reference.length < 5) { status("Enter a valid migration evidence reference before verification.", true); return; }
      if (!confirm(`Confirm that the Pi Mainnet migration for ${record.application_ref} has been independently verified?`)) return;
      try {
        verify.disabled = true;
        status(`Recording Mainnet wallet migration verification for ${record.application_ref}…`);
        const result = await rpc("review_contributor_wallet_migration", {
          p_application_id: record.id,
          p_migration_status: "verified",
          p_evidence_reference: reference,
          p_admin_note: note.value.trim() || null
        });
        if (!result?.success || !result.authorized) fail(result?.message || "Wallet migration verification was not confirmed.");
        await load();
        status(`Mainnet wallet migration verified for ${record.application_ref}. Application approval is now available.`);
      } catch (error) {
        console.error(error);
        status(error?.message || "Wallet migration verification failed.", true);
      } finally { verify.disabled = false; }
    });

    const reject = element("button", "", "Reject Migration Check");
    reject.addEventListener("click", async () => {
      const reason = note.value.trim();
      if (reason.length < 5) { status("Provide a clear reason before rejecting migration verification.", true); return; }
      if (!confirm(`Record migration verification as rejected for ${record.application_ref}?`)) return;
      try {
        reject.disabled = true;
        const result = await rpc("review_contributor_wallet_migration", {
          p_application_id: record.id,
          p_migration_status: "rejected",
          p_evidence_reference: evidence.value.trim() || null,
          p_admin_note: reason
        });
        if (!result?.success || !result.authorized) fail(result?.message || "Migration review decision was not confirmed.");
        await load();
        status(`Migration check rejected for ${record.application_ref}.`);
      } catch (error) {
        console.error(error);
        status(error?.message || "Migration review could not be recorded.", true);
      } finally { reject.disabled = false; }
    });
    actions.append(verify, reject);
    panel.appendChild(actions);
    host.appendChild(panel);
  }

  function renderRecord(record) {
    // Each application is a native, keyboard-accessible collapsible card.
    const card = element("details", "application-record");
    const summary = element("summary", "record-summary");
    const identity = element("div", "record-summary-identity");
    identity.append(
      element("h3", "record-summary-name", record.full_name || "Unnamed applicant"),
      element("span", "record-ref", record.application_ref || "Reference unavailable")
    );
    const summaryMeta = element("div", "record-summary-meta");
    summaryMeta.append(
      element("span", "record-summary-email", record.contact_email || "Email not provided"),
      element("span", "record-summary-date", `Submitted: ${displayDate(record.created_at)}`)
    );
    const summarySide = element("div", "record-summary-side");
    summarySide.append(
      element("span", "record-status", String(record.status || "submitted").replaceAll("_", " ").toUpperCase()),
      element("span", "record-summary-hint", "Open application")
    );
    summary.append(identity, summaryMeta, summarySide);

    // Keep only one application expanded at a time to reduce page length.
    card.addEventListener("toggle", () => {
      if (!card.open) return;
      document.querySelectorAll(".application-record[open]").forEach((other) => {
        if (other !== card) other.open = false;
      });
    });

    const main = element("div", "record-main");
    addMeta(main, "Email (applicant-supplied)", record.contact_email);
    addMeta(main, "Pi Mainnet wallet address", record.pi_wallet_address);
    addMeta(main, "Pi identity", record.applicant_pi_uid || "Not connected yet — expected after invitation is opened in Pi Browser");
    renderApplicantProfile(record, main);
    addMeta(main, "Occupation", record.occupation);
    addMeta(main, "Primary expertise", record.primary_expertise);
    addMeta(main, "Submitted", displayDate(record.created_at));
    main.append(element("h4", "", "Contribution areas"));
    const tags = element("div", "areas-tags");
    (Array.isArray(record.contribution_areas) ? record.contribution_areas : []).forEach((area) => tags.appendChild(element("span", "", area)));
    main.appendChild(tags);
    main.append(element("h4", "", "Relevant experience"), element("p", "", record.experience_summary || "Not provided"));
    main.append(element("h4", "", "Contribution statement"), element("p", "", record.contribution_statement || "Not provided"));
    if (record.applicant_status_message) main.append(element("h4", "", "Applicant-facing status message"), element("p", "", record.applicant_status_message));
    renderWalletMigrationReview(record, main);

    const review = element("div", "record-review");
    const label = element("label", "", "Application decision");
    const select = element("select");
    [["under_review","Under review"],["needs_information","Request information"],["approved","Approve application"],["rejected","Reject application"]].forEach(([value,title]) => {
      const opt = element("option", "", title);
      opt.value = value;
      if (value === "approved" && String(record.wallet_migration_status || "pending") !== "verified") opt.disabled = true;
      select.appendChild(opt);
    });
    if (record.status === "approved") select.value = "approved";
    label.appendChild(select);
    review.appendChild(label);

    const messageLabel = element("label", "", "Message shown to applicant");
    const message = element("textarea");
    message.rows = 3;
    message.maxLength = 1000;
    message.placeholder = "Explain the decision or what information is needed.";
    message.value = record.applicant_status_message || "";
    messageLabel.appendChild(message);
    review.appendChild(messageLabel);

    const noteLabel = element("label", "", "Private admin note (not visible to applicant)");
    const note = element("textarea");
    note.rows = 2;
    note.maxLength = 2000;
    note.placeholder = "Internal review note (optional).";
    note.value = record.admin_notes || "";
    noteLabel.appendChild(note);
    review.appendChild(noteLabel);

    const actions = element("div", "review-actions");
    const save = element("button", "save-review", "Save decision");
    save.addEventListener("click", async () => {
      try {
        if (select.value === "approved" && String(record.wallet_migration_status || "pending") !== "verified") {
          fail("Verify the applicant's Pi Mainnet wallet migration before approving this application.");
        }
        save.disabled = true;
        status(`Recording review for ${record.application_ref}…`);
        const result = await rpc("review_contributor_application", {
          p_application_id: record.id,
          p_status: select.value,
          p_applicant_message: message.value.trim() || null,
          p_admin_note: note.value.trim() || null
        });
        if (!result?.success || !result.authorized) fail(result?.message || "Review decision was not confirmed.");
        await load();
        status(`Saved review for ${record.application_ref}.`);
      } catch (error) {
        console.error(error);
        status(error?.message || "Review action failed.", true);
      } finally { save.disabled = false; }
    });
    const isReviewable = ["submitted", "under_review", "needs_information", "approved"].includes(String(record.status || "").toLowerCase());
    if (!isReviewable) {
      select.disabled = true; message.disabled = true; note.disabled = true; save.disabled = true;
      save.title = "This application is no longer open for review decisions.";
    }
    actions.appendChild(save);

    const migrationVerified = String(record.wallet_migration_status || "pending") === "verified";
    const canIssue = ["approved", "invite_issued"].includes(String(record.status || "").toLowerCase());
    if (canIssue && migrationVerified && !record.has_active_invitation && record.status !== "onboarded") {
      const issue = element("button", "issue-invitation", "Create one-time email invitation");
      issue.addEventListener("click", async () => {
        if (!confirm(`Create a one-time invitation for ${record.application_ref}? The recipient must open it in Pi Browser and authenticate using the same wallet verified in this application.`)) return;
        try {
          issue.disabled = true;
          status(`Creating email-bound Contributor invitation for ${record.application_ref}…`);
          const data = await rpc("create_contributor_invitation_for_application", {
            p_application_id: record.id,
            p_expires_in_hours: 168
          });
          if (!data?.success || !data?.invitation_token) fail(data?.message || "No one-time invitation token was returned.");
          const link = new URL(ONBOARDING);
          link.searchParams.set("token", data.invitation_token);
          $("invitationLink").value = link.toString();
          $("invitationExpiry").textContent = data.expires_at ? `Expires ${new Date(data.expires_at).toLocaleString()}` : "Expiration confirmed by database";
          $("invitationPanel").classList.remove("hidden");
          status(`Created one-time invitation for ${record.application_ref}. Copy the link now; it cannot be retrieved again.`);
          await load();
          window.scrollTo({ top: $("invitationPanel").getBoundingClientRect().top + window.scrollY - 90, behavior: "smooth" });
        } catch (error) {
          console.error(error);
          status(error?.message || "Invitation creation failed.", true);
        } finally { issue.disabled = false; }
      });
      actions.appendChild(issue);
    } else if (record.has_active_invitation) {
      const revoke = element("button", "", "Revoke active invitation");
      revoke.addEventListener("click", async () => {
        if (!record.active_invitation_id) { status("Active invitation ID is unavailable; refresh the queue.", true); return; }
        if (!confirm(`Revoke the active one-time invitation for ${record.application_ref}? The applicant will need a newly issued link.`)) return;
        try {
          revoke.disabled = true;
          const result = await rpc("revoke_contributor_invitation", {
            p_invitation_id: record.active_invitation_id,
            p_revoke_reason: "Reissued from Contributor Applications workspace by Super Admin."
          });
          if (!result?.success || !result.authorized) fail(result?.message || "Invitation revocation was not confirmed.");
          await load();
          status(`Revoked the active invitation for ${record.application_ref}. You may now issue a replacement.`);
        } catch (error) {
          console.error(error);
          status(error?.message || "Invitation revocation failed.", true);
        } finally { revoke.disabled = false; }
      });
      actions.appendChild(revoke);
      review.append(element("p", "warning-note", "The raw token cannot be retrieved. Revoke it above before issuing a replacement if the original link was lost."));
    } else if (canIssue && !migrationVerified) {
      review.append(element("p", "warning-note", "The application is approved but cannot receive an invitation until Pi Mainnet wallet migration is verified."));
    }

    review.append(actions, element("p", "warning-note", "Contributor Application is a pre-invitation review. Pi identity authentication and wallet ownership matching occur when the one-time invitation is opened in Pi Browser."));
    const details = element("div", "record-details");
    details.append(main, review);
    card.append(summary, details);
    return card;
  }

  function render(rows) {
    records = Array.isArray(rows) ? rows : [];
    $("totalCount").textContent = String(records.length);
    $("pendingCount").textContent = String(records.filter((r) => ["submitted", "under_review", "needs_information"].includes(String(r.status || ""))).length);
    const host = $("applicationRecords");
    host.replaceChildren();
    $("emptyState").classList.toggle("hidden", records.length > 0);
    records.forEach((record) => host.appendChild(renderRecord(record)));
  }
  async function load() {
    const data = await rpc("list_contributor_applications");
    if (!data?.success || !data.authorized || String(data.network).toLowerCase() !== "mainnet") fail(data?.message || "Application queue access denied.");
    render(data.records);
  }
  async function init() {
    if (initialized) return;
    try {
      assertMainnet();
      const a = auth();
      await a.init();
      adminContext = await a.requireAdmin({ redirect: false });
      if (!adminContext) { location.replace(LOGIN); return; }
      await freshAal2();
      $("authorization").textContent = "AUTHORIZED";
      $("securityState").textContent = "Authenticated · AAL2";
      $("securityLevel").textContent = "AAL2 VERIFIED";
      $("queuePanel").classList.remove("hidden");
      await load();
      status("Contributor application queue ready.");
      initialized = true;
    } catch (error) {
      console.error(error);
      $("authorization").textContent = "DENIED";
      $("securityState").textContent = "Security verification failed";
      $("securityLevel").textContent = "RESTRICTED";
      $("deniedPanel").classList.remove("hidden");
      status(error?.message || "Contributor application authorization failed.", true);
    }
  }

  $("refreshButton").addEventListener("click", async () => {
    try { $("refreshButton").disabled = true; await load(); status("Application queue refreshed."); }
    catch (error) { status(error?.message || "Refresh failed.", true); }
    finally { $("refreshButton").disabled = false; }
  });
  $("logoutButton").addEventListener("click", async () => {
    try { await auth().signOut(); } finally { location.replace(LOGIN); }
  });
  $("clearInvitationButton").addEventListener("click", () => {
    $("invitationLink").value = "";
    $("invitationExpiry").textContent = "";
    $("invitationPanel").classList.add("hidden");
  });
  $("copyInvitationButton").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("invitationLink").value);
      status("Invitation link copied. Deliver it to the applicant's reviewed contact email. Pi authentication will occur when the link is opened in Pi Browser.");
    } catch (_) {
      status("Copy failed. Select and copy the link manually; do not refresh before saving it.", true);
    }
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})(window, document);
