(function (window, document) {
  "use strict";

  const LOGIN_PAGE = "admin-login.html";
  const MFA_PAGE = "admin-mfa.html";
  const RPC = Object.freeze({
    directory: "get_external_project_custody_profile_directory",
    workspace: "get_external_project_custody_admin_workspace",
    start: "start_external_project_custody_review",
    configure: "configure_external_project_custody",
    reviewControl: "review_external_project_custody_control",
    complete: "complete_external_project_custody_review"
  });

  const $ = (id) => document.getElementById(id);
  let adminContext = null;
  let directory = [];
  let selectedApplicationId = null;
  let currentProject = null;
  let currentWorkspace = null;
  let busy = false;

  function fail(message) {
    throw new Error(String(message || "External custody profile operation failed."));
  }

  function label(value) {
    return String(value || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function display(value) {
    return value === null || value === undefined || value === "" ? "—" : String(value);
  }

  function status(message, isError) {
    const host = $("pageStatus");
    host.textContent = message || "";
    host.className = "status" + (isError ? " error" : "");
  }

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined && content !== null) node.textContent = String(content);
    return node;
  }

  function mainnetClient() {
    const environment = window.ALBukhrEnvironment;
    if (!environment || typeof environment.isKnown !== "function" || !environment.isKnown() || !environment.isMainnet()) {
      fail("External Custody Profile Governance is available only on ALBUKHR MAINNET.");
    }
    const core = window.ALBUKHR_SUPABASE;
    if (!core || !core.client || String(core.environment).toLowerCase() !== "mainnet" || String(core.network).toLowerCase() !== "mainnet") {
      fail("The authoritative Mainnet Supabase Core is unavailable or has the wrong network.");
    }
    return core.client;
  }

  function auth() {
    if (!window.AlbukhrSupabaseAdminAuth) fail("ALBUKHR Admin Auth is unavailable.");
    return window.AlbukhrSupabaseAdminAuth;
  }

  async function requireFreshAal2() {
    const authApi = auth();
    const preliminary = await authApi.requireAdmin({ redirect: false });
    if (!preliminary) {
      window.location.replace(LOGIN_PAGE);
      fail("An active Mainnet Admin session is required.");
    }
    if (preliminary.mfa_required !== true) fail("Mandatory MFA must be enabled for this Admin account.");

    const mfa = await authApi.ensureMfa();
    if (!mfa || mfa.required !== true || mfa.verified !== true) {
      window.location.replace(MFA_PAGE);
      fail("Complete MFA verification before using External Custody Profile Governance.");
    }

    const assurance = await mainnetClient().auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (!assurance.data || assurance.data.currentLevel !== "aal2") {
      window.location.replace(MFA_PAGE);
      fail("The current Supabase session does not have AAL2 assurance.");
    }

    adminContext = await authApi.refreshAdminContext();
    if (!adminContext || adminContext.is_admin !== true || adminContext.status !== "active") {
      fail("The Mainnet security layer no longer recognizes this account as an active Admin.");
    }
    const roles = Array.isArray(adminContext.roles) ? adminContext.roles : [];
    if (!roles.includes("super_admin") && !roles.includes("approval_admin")) {
      fail("External custody profile governance requires global Super Admin or Approval Admin authority.");
    }
    return adminContext;
  }

  async function rpc(name, parameters) {
    await requireFreshAal2();
    const result = await mainnetClient().schema("albukhr_security").rpc(name, parameters || {});
    if (result.error) throw result.error;
    return result.data;
  }

  function requireSuccess(result) {
    if (!result || result.success !== true) {
      fail(result && result.message ? result.message : "The Mainnet security RPC did not confirm the operation.");
    }
    if (result.network && String(result.network).toLowerCase() !== "mainnet") {
      fail("The server returned a non-Mainnet custody response.");
    }
    return result;
  }

  function setBusy(button, value, busyText) {
    if (!button) return;
    if (value) {
      button.dataset.originalText = button.textContent;
      button.disabled = true;
      button.textContent = busyText || "Submitting...";
    } else {
      button.disabled = false;
      button.textContent = button.dataset.originalText || button.textContent;
      delete button.dataset.originalText;
    }
  }

  function addGateState(id, gateId, state, detail) {
    const gate = $(gateId);
    const ready = state === true;
    gate.classList.toggle("ready", ready);
    $(id).textContent = ready ? "READY" : "BLOCKED";
    $(id.replace("State", "Detail")).textContent = detail || (ready ? "Verified current version" : "Required before custody review");
  }

  function renderBlockers(rows) {
    const host = $("startBlockers");
    host.replaceChildren();
    const blockers = Array.isArray(rows) ? rows : [];
    if (!blockers.length) {
      host.appendChild(element("div", "blocker ok", "All prerequisite gates are ready. Custody profile creation is available."));
      return;
    }
    blockers.forEach((item) => {
      host.appendChild(element("div", "blocker", item.message || label(item.code)));
    });
  }

  function renderDirectory() {
    const select = $("projectSelect");
    const previousId = selectedApplicationId;
    select.replaceChildren();
    select.appendChild(element("option", "", directory.length ? "Select an External Mainnet project" : "No converted External Mainnet projects are available"));
    directory.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.application_id;
      option.textContent = String(item.project_name || "External Project") + " • " + String(item.project_code || "—") + " • " + label(item.custody && item.custody.status || "profile_not_started");
      select.appendChild(option);
    });
    select.disabled = directory.length === 0;
    if (!directory.length) {
      selectedApplicationId = null;
      $("projectWorkspace").hidden = true;
      return;
    }
    const preferred = directory.find((item) => item.application_id === previousId) || directory[0];
    select.value = preferred.application_id;
    selectedApplicationId = preferred.application_id;
  }

  function renderProjectFacts(item) {
    $("projectName").textContent = display(item.project_name);
    $("projectCode").textContent = display(item.project_code);
    $("applicationCode").textContent = display(item.application_code);
    $("applicationStatus").textContent = label(item.application_status);
    $("projectStatus").textContent = label(item.project_status);
    const profile = item.custody || null;
    $("profileStatus").textContent = profile ? label(profile.status) : "NOT STARTED";
    $("profileVersion").textContent = profile ? "Version " + display(profile.version_number) : "No profile version";

    addGateState("fundingState", "fundingGate", item.funding && item.funding.ready === true,
      item.funding && item.funding.plan_id ? "Approved capital: " + display(item.funding.approved_capital_requirement) + " PI • Version " + display(item.funding.version_number) : "No approved positive-capital funding plan");
    addGateState("ddState", "ddGate", item.due_diligence && item.due_diligence.ready === true,
      item.due_diligence && item.due_diligence.case_id ? label(item.due_diligence.status) + " • " + label(item.due_diligence.overall_state) + " • Version " + display(item.due_diligence.version_number) : "No verified due-diligence case");
    addGateState("riskState", "riskGate", item.risk && item.risk.ready === true,
      item.risk && item.risk.profile_id ? label(item.risk.status) + " • " + label(item.risk.assessment_state) + " • Version " + display(item.risk.version_number) : "No verified risk assessment");

    const ready = item.prerequisites_ready === true;
    $("gateDecision").textContent = ready ? "PREREQUISITES READY" : "BLOCKED";
    $("gateDecision").className = "tag " + (ready ? "" : "warning");
    renderBlockers(item.start_blockers);
    const start = $("startButton");
    start.hidden = item.can_start_profile !== true;
    start.textContent = profile ? "Start a new custody profile version" : "Start custody review";
  }

  function makeField(form, caption, name, type, value, options) {
    const cfg = options || {};
    const wrapper = element("label", cfg.className || "");
    wrapper.appendChild(element("span", "", caption));
    let control;
    if (type === "textarea") {
      control = document.createElement("textarea");
      control.rows = cfg.rows || 2;
    } else if (type === "select") {
      control = document.createElement("select");
      (cfg.options || []).forEach((item) => {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.label;
        control.appendChild(option);
      });
    } else {
      control = document.createElement("input");
      control.type = type || "text";
    }
    control.name = name;
    if (value !== undefined && value !== null) control.value = String(value);
    if (cfg.required) control.required = true;
    if (cfg.minLength) control.minLength = cfg.minLength;
    if (cfg.maxLength) control.maxLength = cfg.maxLength;
    if (cfg.readOnly) control.readOnly = true;
    if (cfg.placeholder) control.placeholder = cfg.placeholder;
    wrapper.appendChild(control);
    form.appendChild(wrapper);
    return control;
  }

  function renderConfiguration(profile) {
    const host = $("configurationForm");
    host.replaceChildren();
    const editable = profile && ["in_progress", "blocked"].includes(profile.status) && profile.source_versions_current === true;
    const requirement = makeField(host, "Custody requirement", "custody_requirement", "select", profile.custody_requirement || "required", {
      required: true,
      options: [{value:"required",label:"Required"},{value:"not_required",label:"Not required"}]
    });
    const model = makeField(host, "Custody model", "custody_model", "select", profile.custody_model || "escrow", {
      required: true,
      options: [
        {value:"escrow",label:"Escrow"},
        {value:"segregated_custody",label:"Segregated custody"},
        {value:"controlled_release",label:"Controlled release"},
        {value:"third_party_custodian",label:"Third-party custodian"},
        {value:"not_applicable",label:"Not applicable"}
      ]
    });
    makeField(host, "Asset code", "asset_code", "text", "PI", {readOnly:true,required:true});
    makeField(host, "Custody provider / arrangement", "custody_provider", "text", profile.custody_provider || "", {maxLength:200,placeholder:"Institution, wallet control or custody arrangement"});
    makeField(host, "Custody reference", "custody_reference", "text", profile.custody_reference || "", {maxLength:300});
    makeField(host, "Public custody account address", "custody_account_address", "text", profile.custody_account_address || "", {maxLength:300,placeholder:"Public address only; never enter a secret key"});
    const actions = element("div", "form-actions span-all");
    const button = element("button", "primary", "Save custody configuration");
    button.type = "submit";
    button.disabled = !editable;
    actions.appendChild(button);
    host.appendChild(actions);
    requirement.addEventListener("change", () => {
      if (requirement.value === "not_required") model.value = "not_applicable";
      else if (model.value === "not_applicable") model.value = "escrow";
    });
    host.onsubmit = async (event) => {
      event.preventDefault();
      if (!editable || busy) return;
      const values = new FormData(host);
      await perform(button, "Saving custody configuration...", async () => {
        const result = await rpc(RPC.configure, {
          p_profile_id: profile.id,
          p_custody_requirement: values.get("custody_requirement"),
          p_custody_model: values.get("custody_model"),
          p_asset_code: "PI",
          p_custody_provider: String(values.get("custody_provider") || "").trim() || null,
          p_custody_reference: String(values.get("custody_reference") || "").trim() || null,
          p_custody_account_address: String(values.get("custody_account_address") || "").trim() || null
        });
        requireSuccess(result);
      }, "Custody configuration saved. All required controls must be reviewed again.");
    };
    if (!editable) host.appendChild(element("p", "boundary-note", "Configuration is read-only because this profile is terminal or its source versions are no longer current."));
  }

  function makeControlSelect(name, value, values) {
    const select = document.createElement("select");
    select.name = name;
    values.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      select.appendChild(option);
    });
    select.value = value || values[0].value;
    return select;
  }

  function renderControls(profile, controls) {
    const host = $("controlList");
    host.replaceChildren();
    const rows = Array.isArray(controls) ? controls : [];
    $("controlCount").textContent = rows.length + " controls";
    if (!rows.length) {
      host.appendChild(element("div", "empty", "No custody controls are linked to this profile. Verify the active EXTERNAL_CUSTODY_V1 catalogue and start a new profile if required."));
      return;
    }

    const editable = profile && ["in_progress", "blocked"].includes(profile.status)
      && profile.custody_requirement === "required"
      && profile.source_versions_current === true;

    rows.forEach((control) => {
      const card = element("article", "control-card");
      const head = element("div", "control-head");
      const copy = element("div", "");
      copy.appendChild(element("strong", "", display(control.title) + " • " + display(control.control_code)));
      copy.appendChild(element("small", "", control.description || "No additional description."));
      head.appendChild(copy);
      head.appendChild(element("span", "tag" + (control.required ? " warning" : ""), control.required ? "REQUIRED" : "OPTIONAL"));
      card.appendChild(head);
      card.appendChild(element("div", "control-meta", "Current state: " + label(control.state) + " • Evidence: " + label(control.evidence_level)));

      const form = element("form", "control-form");
      const stateLabel = element("label", "");
      stateLabel.appendChild(element("span", "", "Decision state"));
      stateLabel.appendChild(makeControlSelect("state", control.state || "not_assessed", [
        {value:"not_assessed",label:"Not assessed"},
        {value:"satisfied",label:"Satisfied"},
        {value:"failed",label:"Failed"},
        {value:"blocked",label:"Blocked"},
        {value:"not_applicable",label:"Not applicable"}
      ]));
      form.appendChild(stateLabel);

      const evidenceLabel = element("label", "");
      evidenceLabel.appendChild(element("span", "", "Evidence level"));
      evidenceLabel.appendChild(makeControlSelect("evidence_level", control.evidence_level || "", [
        {value:"",label:"Select evidence level"},
        {value:"verified_system",label:"Verified system"},
        {value:"documentary",label:"Documentary"},
        {value:"project_declaration",label:"Project declaration"},
        {value:"forecast_assumption",label:"Forecast assumption"}
      ]));
      form.appendChild(evidenceLabel);

      const referenceLabel = element("label", "wide");
      referenceLabel.appendChild(element("span", "", "Evidence reference (JSON object)"));
      const reference = document.createElement("textarea");
      reference.name = "evidence_reference";
      reference.rows = 3;
      reference.value = JSON.stringify(control.evidence_reference && typeof control.evidence_reference === "object" ? control.evidence_reference : {}, null, 2);
      reference.placeholder = '{"document":"...","source":"..."}';
      referenceLabel.appendChild(reference);
      form.appendChild(referenceLabel);

      const notesLabel = element("label", "wide");
      notesLabel.appendChild(element("span", "", "Reviewer notes"));
      const notes = document.createElement("textarea");
      notes.name = "notes";
      notes.rows = 2;
      notes.maxLength = 2000;
      notes.value = control.notes || "";
      notesLabel.appendChild(notes);
      form.appendChild(notesLabel);

      const button = element("button", "primary", "Save control review");
      button.type = "submit";
      button.disabled = !editable || control.required === false;
      form.appendChild(button);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!editable || busy || control.required === false) return;
        const values = new FormData(form);
        let evidenceReference;
        try {
          evidenceReference = JSON.parse(String(values.get("evidence_reference") || "{}"));
        } catch (_) {
          status("Evidence reference must be valid JSON.", true);
          return;
        }
        if (!evidenceReference || Array.isArray(evidenceReference) || typeof evidenceReference !== "object") {
          status("Evidence reference must be a JSON object.", true);
          return;
        }
        await perform(button, "Saving control review...", async () => {
          const result = await rpc(RPC.reviewControl, {
            p_profile_id: profile.id,
            p_control_code: control.control_code,
            p_state: values.get("state"),
            p_evidence_level: values.get("evidence_level") || null,
            p_evidence_reference: evidenceReference,
            p_notes: String(values.get("notes") || "").trim() || null
          });
          requireSuccess(result);
        }, "Custody control decision recorded.");
      });
      card.appendChild(form);
      if (!editable) card.appendChild(element("div", "control-meta", control.required === false ? "Optional controls remain not applicable until the requirement is changed." : "This control is read-only until the profile is current and in progress."));
      host.appendChild(card);
    });
  }

  function renderCompletion(profile, globalCustody) {
    const form = $("completeForm");
    const button = $("completeButton");
    const editable = profile && ["in_progress", "blocked"].includes(profile.status)
      && profile.source_versions_current === true;
    form.hidden = !profile;
    button.disabled = !editable;
    const result = $("completionResult");
    result.replaceChildren();
    if (globalCustody && globalCustody.ready === true) {
      result.appendChild(element("div", "blocker ok", "Global Custody readiness is READY for this custody profile."));
    } else if (profile && profile.custody_requirement === "required") {
      result.appendChild(element("div", "blocker", "Global Custody must contain a verified principal account and any required escrow account before the External custody review can become READY."));
    }
    if (profile && profile.source_versions_current !== true) {
      result.appendChild(element("div", "blocker", "Source funding, due-diligence or risk versions are stale. Start a new custody profile version."));
    }
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!editable || busy) return;
      const summary = String($("completionSummary").value || "").trim();
      if (summary.length < 10 || summary.length > 2000) {
        status("A completion summary between 10 and 2,000 characters is required.", true);
        return;
      }
      await perform(button, "Evaluating custody readiness...", async () => {
        const decision = requireSuccess(await rpc(RPC.complete, {
          p_profile_id: profile.id,
          p_summary: summary
        }));
        const host = $("completionResult");
        host.replaceChildren();
        const ready = decision.status === "ready";
        host.appendChild(element("div", ready ? "blocker ok" : "blocker", "Server decision: " + label(decision.status) + " • " + display(decision.satisfied_control_count) + "/" + display(decision.required_control_count) + " required controls satisfied."));
        const blockers = Array.isArray(decision.blocking_reasons) ? decision.blocking_reasons : [];
        blockers.forEach((item) => host.appendChild(element("div", "blocker", item.message || label(item.code) || JSON.stringify(item))));
      }, "Custody review evaluated by the Mainnet readiness RPC.");
    };
  }

  function renderProfileWorkspace(data) {
    const profile = data && data.custody && data.custody.id ? data.custody : null;
    $("profileWorkspace").hidden = !profile;
    if (!profile) return;
    renderConfiguration(profile);
    renderControls(profile, data.controls || []);
    renderCompletion(profile, data.global_custody || {});
  }

  async function loadProject(applicationId) {
    const item = directory.find((entry) => entry.application_id === applicationId);
    if (!item) fail("Select an External project returned by the protected Mainnet directory.");
    selectedApplicationId = applicationId;
    currentProject = item;
    renderProjectFacts(item);
    $("projectWorkspace").hidden = false;
    status("Loading the selected converted External custody workspace...");
    const workspace = requireSuccess(await rpc(RPC.workspace, { p_application_id: applicationId }));
    if (workspace.network !== "mainnet" || workspace.application?.id !== applicationId || workspace.application?.status !== "converted") {
      fail("The custody profile workspace is not bound to the selected converted Mainnet application.");
    }
    currentWorkspace = workspace;
    renderProfileWorkspace(workspace);
    status("External custody profile workspace loaded. No wallet or PI movement was performed.");
  }

  async function perform(button, busyText, action, successMessage) {
    if (busy) return;
    busy = true;
    setBusy(button, true, busyText);
    try {
      await action();
      await refreshSelected();
      status(successMessage || "Mainnet custody workflow updated.");
    } catch (error) {
      console.error("[ALBUKHR EXTERNAL CUSTODY PROFILE]", error);
      status(error && error.message || "External custody operation failed.", true);
    } finally {
      setBusy(button, false);
      busy = false;
    }
  }

  async function refreshSelected() {
    const result = requireSuccess(await rpc(RPC.directory, {}));
    directory = Array.isArray(result.projects) ? result.projects : [];
    const selected = directory.find((item) => item.application_id === selectedApplicationId);
    renderDirectory();
    if (selected) {
      $("projectSelect").value = selected.application_id;
      await loadProject(selected.application_id);
    } else if (directory.length) {
      await loadProject(directory[0].application_id);
    } else {
      $("projectWorkspace").hidden = true;
    }
  }

  async function loadDirectory() {
    status("Loading converted External Mainnet projects and custody prerequisites...");
    const result = requireSuccess(await rpc(RPC.directory, {}));
    if (result.authorized !== true || result.network !== "mainnet") fail("The server did not confirm global Mainnet External reviewer authorization.");
    directory = Array.isArray(result.projects) ? result.projects : [];
    renderDirectory();
    if (!directory.length) {
      $("projectWorkspace").hidden = true;
      status("No converted External Mainnet projects are available to this reviewer.");
      return;
    }
    const selected = directory.find((item) => item.application_id === selectedApplicationId) || directory[0];
    await loadProject(selected.application_id);
  }

  function bind() {
    $("refreshButton").addEventListener("click", () => loadDirectory().catch((error) => status(error.message, true)));
    $("projectSelect").addEventListener("change", (event) => {
      if (event.target.value) loadProject(event.target.value).catch((error) => status(error.message, true));
    });
    $("startButton").addEventListener("click", async () => {
      if (!currentProject || currentProject.can_start_profile !== true || busy) return;
      const button = $("startButton");
      await perform(button, "Starting custody review...", async () => {
        const result = requireSuccess(await rpc(RPC.start, { p_application_id: currentProject.application_id }));
        if (!result.profile_id) fail("The custody start RPC did not return a profile ID.");
      }, "Custody profile created or resumed. Configure the PI custody requirement and review its controls.");
    });
    $("logoutButton").addEventListener("click", async () => {
      try { await auth().signOut(); } finally { window.location.replace(LOGIN_PAGE); }
    });
  }

  async function init() {
    try {
      const environment = window.ALBukhrEnvironment;
      if (!environment || !environment.isKnown() || !environment.isMainnet()) {
        fail("External Custody Profile Governance is Mainnet-only. Testnet and unknown environments are rejected.");
      }
      await auth().init();
      adminContext = await auth().requireAdmin({ redirect: false });
      if (!adminContext) {
        window.location.replace(LOGIN_PAGE);
        return;
      }
      await requireFreshAal2();
      $("securityState").textContent = "MAINNET • AAL2 • GLOBAL EXTERNAL REVIEWER";
      bind();
      await loadDirectory();
    } catch (error) {
      console.error("[ALBUKHR EXTERNAL CUSTODY PROFILE INIT]", error);
      $("securityState").textContent = "ACCESS BLOCKED";
      status(error && error.message || "External custody profile authorization failed.", true);
    }
  }

  init();
})(window, document);
