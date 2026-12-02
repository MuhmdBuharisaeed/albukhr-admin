/*
 * ALBUKHR CORE PROJECT PREPARATION WORKSPACE
 * Mainnet-only, RPC-only preparation and review UI.
 *
 * The database is authoritative for project scope, Core Admin assignment,
 * reviewer entitlements, section validation, version immutability and audit.
 * This page never writes public.projects, Treasury, custody, payments,
 * staking positions, reserves or readiness snapshots directly.
 */
(function (window, document) {
  "use strict";

  const LOGIN_URL = "admin-login.html";
  const MFA_URL = "admin-mfa.html";
  const MAINNET = "mainnet";
  const SCHEMA = "albukhr_security";
  const RPC = Object.freeze({
    PROJECTS: "get_core_project_preparation_accessible_projects",
    FORM_SCHEMA: "get_core_project_preparation_form_schema",
    WORKSPACE: "get_core_project_preparation_workspace",
    SAVE_DRAFT: "save_core_project_preparation_draft",
    SUBMIT: "submit_core_project_preparation_section",
    REVIEW: "review_core_project_preparation_section"
  });

  const $ = (id) => document.getElementById(id);
  let client = null;
  let adminAuth = null;
  let adminContext = null;
  let projectRecords = [];
  let formSections = [];
  let workspace = null;
  let selectedProjectId = null;
  let busy = false;

  function setStatus(message, isError) {
    const el = $("pageStatus");
    if (!el) return;
    el.textContent = String(message || "");
    el.className = "page-status" + (isError ? " error" : "");
  }

  function fail(message) {
    throw new Error(String(message || "Core preparation workspace error."));
  }

  function assertMainnet() {
    const env = window.ALBukhrEnvironment;
    const core = window.ALBUKHR_SUPABASE;
    if (!env || typeof env.isKnown !== "function" || typeof env.isMainnet !== "function" ||
        !env.isKnown() || !env.isMainnet()) {
      fail("Core preparation is available only on the approved ALBUKHR Mainnet host.");
    }
    if (!core || String(core.network || "").toLowerCase() !== MAINNET ||
        String(core.environment || "").toLowerCase() !== MAINNET || !core.client) {
      fail("The ALBUKHR Supabase Core is not connected to Mainnet.");
    }
    client = core.client;
  }

  function normalize(raw) {
    return Array.isArray(raw) ? (raw[0] || null) : raw;
  }

  async function rpc(name, args) {
    assertMainnet();
    const response = await client.schema(SCHEMA).rpc(name, args || {});
    if (response.error) throw response.error;
    return normalize(response.data);
  }

  function text(node, value) {
    if (node) node.textContent = String(value == null ? "" : value);
  }

  function prettyState(value) {
    return String(value || "not_started").replace(/_/g, " ").toUpperCase();
  }

  function isEditable(section) {
    return ["not_started", "draft", "changes_required"].includes(String(section.section_state || ""));
  }

  function fieldValue(payload, field) {
    if (!payload || !Object.prototype.hasOwnProperty.call(payload, field.field_code)) return "";
    const value = payload[field.field_code];
    if (field.field_type === "required_acknowledgement") return value === true;
    if (field.field_type === "non_empty_array" || field.field_type === "non_empty_object" ||
        field.field_type === "approved_duration_array") {
      return JSON.stringify(value, null, 2);
    }
    return value == null ? "" : String(value);
  }

  function fieldControl(field, payload, disabled) {
    const wrapper = document.createElement("div");
    wrapper.className = "field";
    if (["long_text", "non_empty_array", "non_empty_object", "approved_duration_array"].includes(field.field_type)) {
      wrapper.classList.add("full");
    }

    if (field.field_type === "required_acknowledgement") {
      const row = document.createElement("div");
      row.className = "ack-row";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = fieldValue(payload, field) === true;
      input.disabled = Boolean(disabled);
      input.dataset.fieldCode = field.field_code;
      input.dataset.fieldType = field.field_type;
      const label = document.createElement("label");
      label.textContent = field.field_label + (field.is_required ? " *" : "");
      row.append(input, label);
      wrapper.appendChild(row);
    } else {
      const label = document.createElement("label");
      label.textContent = field.field_label + (field.is_required ? " *" : "");
      let input;
      if (field.field_type === "long_text" || field.field_type === "non_empty_array" ||
          field.field_type === "non_empty_object" || field.field_type === "approved_duration_array") {
        input = document.createElement("textarea");
        input.rows = field.field_type === "long_text" ? 4 : 5;
        if (field.field_type === "non_empty_array") input.placeholder = '[{"item":"Describe the item"}]';
        if (field.field_type === "non_empty_object") input.placeholder = '{"item":{"amount":1000,"currency":"NGN"}}';
        if (field.field_type === "approved_duration_array") input.placeholder = "[30,90,180,365,730,1095]";
      } else {
        input = document.createElement("input");
        input.type = field.field_type === "positive_number" ? "number" : "text";
        if (field.field_type === "positive_number") {
          input.min = String(field.validation_config && field.validation_config.minimum || "0.00000001");
          input.step = "any";
          input.inputMode = "decimal";
        }
      }
      input.value = fieldValue(payload, field);
      input.disabled = Boolean(disabled);
      input.dataset.fieldCode = field.field_code;
      input.dataset.fieldType = field.field_type;
      if (field.max_length && input.tagName === "INPUT") input.maxLength = Number(field.max_length);
      label.appendChild(document.createTextNode(" "));
      wrapper.append(label, input);
    }

    if (field.help_text) {
      const help = document.createElement("small");
      help.className = "field-help";
      help.textContent = field.help_text;
      wrapper.appendChild(help);
    }
    return wrapper;
  }

  function readPayload(form) {
    const payload = {};
    const controls = form.querySelectorAll("[data-field-code]");
    controls.forEach((control) => {
      const code = String(control.dataset.fieldCode || "");
      const kind = String(control.dataset.fieldType || "");
      if (!code) return;

      if (kind === "required_acknowledgement") {
        payload[code] = control.checked === true;
        return;
      }

      const raw = String(control.value || "").trim();
      if (!raw) return;

      if (kind === "positive_number") {
        const number = Number(raw);
        if (!Number.isFinite(number) || number <= 0) {
          throw new Error("Enter a valid amount greater than zero for " + code.replace(/_/g, " ") + ".");
        }
        payload[code] = number;
      } else if (kind === "non_empty_array" || kind === "non_empty_object" || kind === "approved_duration_array") {
        let parsed;
        try { parsed = JSON.parse(raw); }
        catch (_) { throw new Error("Enter valid JSON for " + code.replace(/_/g, " ") + "."); }
        const expected = kind === "non_empty_array" || kind === "approved_duration_array" ? "array" : "object";
        if (expected === "array" && !Array.isArray(parsed)) {
          throw new Error(code.replace(/_/g, " ") + " must be a JSON array.");
        }
        if (expected === "object" && (!parsed || Array.isArray(parsed) || typeof parsed !== "object")) {
          throw new Error(code.replace(/_/g, " ") + " must be a JSON object.");
        }
        payload[code] = parsed;
      } else {
        payload[code] = raw;
      }
    });
    return payload;
  }

  function renderReviews(container, version) {
    const reviews = Array.isArray(version && version.reviews) ? version.reviews : [];
    if (!reviews.length) {
      const message = document.createElement("p");
      message.textContent = "No review decisions have been recorded for this submitted version.";
      container.appendChild(message);
      return;
    }
    const list = document.createElement("div");
    list.className = "review-list";
    reviews.forEach((review) => {
      const item = document.createElement("div");
      item.className = "review-item";
      const heading = document.createElement("b");
      heading.textContent = prettyState(review.reviewer_authority) + " — " + prettyState(review.decision);
      const reviewer = document.createElement("span");
      reviewer.textContent = " · reviewer …" + String(review.reviewer_admin_user_id || "").slice(-8);
      item.append(heading, reviewer);
      if (review.rationale) {
        const rationale = document.createElement("div");
        rationale.textContent = String(review.rationale);
        rationale.style.marginTop = "5px";
        rationale.style.color = "#60776d";
        item.appendChild(rationale);
      }
      list.appendChild(item);
    });
    container.appendChild(list);
  }

  function createReviewPanel(section, currentVersion, allowedAuthorities) {
    const panel = document.createElement("div");
    panel.className = "review-panel";
    const heading = document.createElement("h4");
    heading.textContent = "Independent review";
    panel.appendChild(heading);

    const versionReviews = Array.isArray(currentVersion.reviews) ? currentVersion.reviews : [];
    const available = allowedAuthorities.filter((authority) =>
      section.required_authorities.includes(authority) &&
      !versionReviews.some((review) => review.reviewer_authority === authority)
    );

    if (String(currentVersion.created_by || "") === String(adminContext && adminContext.user_id || "")) {
      const message = document.createElement("p");
      message.textContent = "You submitted this version. The database will not allow you to review your own submission.";
      panel.appendChild(message);
    } else if (!available.length) {
      const message = document.createElement("p");
      message.textContent = "No uncompleted reviewer authority is assigned to this Admin for this submitted version.";
      panel.appendChild(message);
    } else {
      const description = document.createElement("p");
      description.textContent = "Your assigned authority: " + available.map(prettyState).join(", ") + ". The server selects the first eligible authority and independently verifies the grant.";
      panel.appendChild(description);

      const actions = document.createElement("div");
      actions.className = "review-actions";
      const approve = document.createElement("button");
      approve.type = "button";
      approve.className = "primary-button";
      approve.textContent = "Approve this version";
      approve.addEventListener("click", () => submitReview(currentVersion.id, "approved"));
      const changes = document.createElement("button");
      changes.type = "button";
      changes.className = "danger-button";
      changes.textContent = "Request changes";
      changes.addEventListener("click", () => submitReview(currentVersion.id, "changes_required"));
      actions.append(approve, changes);
      panel.appendChild(actions);
    }

    renderReviews(panel, currentVersion);
    return panel;
  }

  function renderSection(section, schema, canPrepare, allowedAuthorities) {
    const card = document.createElement("article");
    card.className = "section-card";

    const head = document.createElement("div");
    head.className = "section-card-head";
    const titleBlock = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = section.title;
    const description = document.createElement("p");
    description.textContent = section.description;
    const meta = document.createElement("div");
    meta.className = "section-meta";
    (section.required_authorities || []).forEach((authority) => {
      const tag = document.createElement("span");
      tag.className = "authority-tag";
      tag.textContent = prettyState(authority);
      meta.appendChild(tag);
    });
    titleBlock.append(title, description, meta);
    const status = document.createElement("span");
    status.className = "section-status " + String(section.section_state || "not_started");
    status.textContent = prettyState(section.section_state);
    head.append(titleBlock, status);
    card.appendChild(head);

    const body = document.createElement("div");
    body.className = "section-body";
    const current = section.current_version || null;
    const payload = current && current.payload && typeof current.payload === "object" ? current.payload : {};
    const editable = canPrepare && isEditable(section);

    if (current) {
      const versionMeta = document.createElement("div");
      versionMeta.className = "version-meta";
      versionMeta.textContent = "Current version " + current.version_no + " · " + prettyState(current.version_state) +
        " · SHA-256 " + String(current.content_sha256 || "").slice(0, 16) + "…";
      body.appendChild(versionMeta);
    }

    const form = document.createElement("form");
    form.className = "section-form";
    form.addEventListener("submit", (event) => event.preventDefault());
    const grid = document.createElement("div");
    grid.className = "field-grid";
    (schema.fields || []).forEach((field) => grid.appendChild(fieldControl(field, payload, !editable)));
    form.appendChild(grid);

    if (editable) {
      const actions = document.createElement("div");
      actions.className = "section-actions";
      const save = document.createElement("button");
      save.type = "button";
      save.className = "secondary-button";
      save.textContent = "Save draft";
      save.addEventListener("click", () => saveDraft(section.id, form));
      const submit = document.createElement("button");
      submit.type = "button";
      submit.className = "primary-button";
      submit.textContent = "Submit for review";
      submit.addEventListener("click", () => submitSection(section.id, form));
      actions.append(save, submit);
      form.appendChild(actions);
    } else {
      const readOnly = document.createElement("div");
      readOnly.className = "section-readonly";
      readOnly.textContent = canPrepare
        ? "This section is submitted or approved and is locked against direct editing. A reviewer must request changes before a new version can be prepared."
        : "Read-only reviewer view. The submitted section version cannot be edited here.";
      body.appendChild(readOnly);
    }

    const validation = document.createElement("div");
    validation.className = "validation-error";
    validation.id = "section-error-" + section.id;
    validation.setAttribute("aria-live", "polite");
    form.appendChild(validation);
    body.appendChild(form);

    if (section.section_state === "submitted_for_review" && current && current.version_state === "submitted_for_review") {
      body.appendChild(createReviewPanel(section, current, allowedAuthorities));
    } else if (section.section_state === "approved") {
      const approved = document.createElement("div");
      approved.className = "review-panel";
      const heading = document.createElement("h4");
      heading.textContent = "Section approved";
      approved.appendChild(heading);
      const note = document.createElement("p");
      note.textContent = "The exact current version has received all required independent authority approvals. Other project-level readiness gates still apply.";
      approved.appendChild(note);
      body.appendChild(approved);
    }

    card.appendChild(body);
    return card;
  }

  function updateSummary() {
    const sections = workspace && workspace.preparation && Array.isArray(workspace.preparation.sections)
      ? workspace.preparation.sections : [];
    const approved = sections.filter((section) => section.section_state === "approved").length;
    const review = sections.filter((section) => section.section_state === "submitted_for_review").length;
    const changes = sections.filter((section) => section.section_state === "changes_required").length;
    text($("approvedCount"), approved + " / " + sections.length);
    text($("reviewCount"), review);
    text($("changesCount"), changes);
    const state = workspace && workspace.preparation ? workspace.preparation.profile_state : "not_started";
    text($("profileState"), prettyState(state));
    text($("sectionCountLabel"), sections.length + " REQUIRED SECTIONS");

    const ready = state === "ready_for_liquidity" && Boolean(workspace.preparation.liquidity_authorized_snapshot_id);
    text($("gateTitle"), ready ? "Readiness snapshot authorizes liquidity preflight" : "Liquidity authorization is locked");
    text($("gateBadge"), ready ? "SNAPSHOT AUTHORIZED" : "NOT AUTHORIZED");
    $("gateBadge").className = "state-badge " + (ready ? "ready" : "blocked");
    text($("gateText"), ready
      ? "A readiness snapshot is recorded. The payment API and database settlement must still recheck the snapshot before allowing a Pi payment."
      : "All required sections and independent approvals are necessary, followed by separate Treasury, custody, reserve, disclosure and staking checks. This page does not authorize a Pi liquidity payment.");
  }

  function renderWorkspace() {
    if (!workspace || workspace.authorized !== true || !workspace.project || !workspace.preparation) {
      fail("The Core preparation workspace returned an invalid or unauthorized response.");
    }
    if (String(workspace.network || "").toLowerCase() !== MAINNET ||
        String(workspace.project.network || "").toLowerCase() !== MAINNET ||
        String(workspace.project.project_type || "").toLowerCase() !== "core" ||
        String(workspace.project.id || "") !== selectedProjectId) {
      fail("The returned project does not match the selected Mainnet Core Project scope.");
    }

    text($("projectCode"), workspace.project.project_code + " · CORE SLOT " + workspace.project.core_slot);
    text($("projectName"), workspace.project.name);
    text($("projectMeta"), "MAINNET · " + String(workspace.project.project_type).toUpperCase());
    text($("projectStatus"), prettyState(workspace.project.status));
    text($("scopeLabel"), String(workspace.scope || "AUTHORIZED").replace(/_/g, " ").toUpperCase());

    updateSummary();
    const host = $("sectionsList");
    host.replaceChildren();
    const schemaMap = new Map(formSections.map((section) => [section.section_code, section]));
    const selectedRecord = projectRecords.find((project) => project.project_id === selectedProjectId);
    const canPrepare = Boolean(selectedRecord && selectedRecord.can_prepare);
    const allowed = Array.isArray(workspace.allowed_review_authorities) ? workspace.allowed_review_authorities : [];

    (workspace.preparation.sections || []).forEach((section) => {
      const schema = schemaMap.get(section.section_code);
      if (!schema) return;
      host.appendChild(renderSection(section, schema, canPrepare, allowed));
    });

    if (!host.children.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No preparation sections were returned. Do not assume the project is ready for liquidity.";
      host.appendChild(empty);
    }
  }

  async function loadWorkspace(projectId) {
    selectedProjectId = projectId;
    const result = await rpc(RPC.WORKSPACE, { p_project_id: projectId });
    if (!result || result.authorized !== true) {
      fail(result && result.message ? result.message : "Project preparation workspace access was denied.");
    }
    workspace = result;
    renderWorkspace();
  }

  async function refreshAll() {
    if (busy) return;
    busy = true;
    const button = $("refreshButton");
    if (button) button.disabled = true;
    setStatus("Refreshing authorized Mainnet Core preparation data…");
    try {
      const projectResponse = await rpc(RPC.PROJECTS);
      const schemaResponse = await rpc(RPC.FORM_SCHEMA);
      if (!projectResponse || projectResponse.authorized !== true ||
          String(projectResponse.network || "").toLowerCase() !== MAINNET ||
          !Array.isArray(projectResponse.projects)) {
        fail(projectResponse && projectResponse.message || "No authorized Core preparation projects were returned.");
      }
      if (!schemaResponse || schemaResponse.success !== true ||
          String(schemaResponse.network || "").toLowerCase() !== MAINNET ||
          !Array.isArray(schemaResponse.sections) || schemaResponse.sections.length !== 11) {
        fail("The Core preparation form schema is unavailable or incomplete.");
      }

      projectRecords = projectResponse.projects;
      formSections = schemaResponse.sections;
      const picker = $("projectPicker");
      const previous = selectedProjectId;
      picker.replaceChildren();
      projectRecords.forEach((project) => {
        const option = document.createElement("option");
        option.value = String(project.project_id);
        option.textContent = "Slot " + project.core_slot + " — " + project.name + " (" + project.project_code + ")";
        picker.appendChild(option);
      });
      if (!projectRecords.some((project) => project.project_id === previous)) {
        selectedProjectId = projectRecords[0].project_id;
      }
      picker.value = selectedProjectId;
      picker.disabled = projectRecords.length < 2;
      await loadWorkspace(selectedProjectId);
      $("workspacePanel").classList.remove("hidden");
      $("deniedPanel").classList.add("hidden");
      setStatus("Mainnet Core preparation data loaded. No financial or project lifecycle status was changed.");
    } catch (error) {
      console.error("[ALBUKHR CORE PREPARATION]", error);
      workspace = null;
      $("workspacePanel").classList.add("hidden");
      $("deniedPanel").classList.remove("hidden");
      text($("deniedMessage"), error && error.message ? error.message : "Preparation data could not be loaded.");
      setStatus(error && error.message ? error.message : "Preparation data could not be loaded.", true);
    } finally {
      busy = false;
      if (button) button.disabled = false;
    }
  }

  function showSectionError(sectionId, message) {
    const el = $("section-error-" + sectionId);
    if (el) el.textContent = String(message || "");
  }

  async function saveDraft(sectionId, form) {
    if (busy) return;
    try {
      const payload = readPayload(form);
      busy = true;
      setStatus("Saving the new immutable draft version…");
      const result = await rpc(RPC.SAVE_DRAFT, { p_section_id: sectionId, p_payload: payload });
      if (!result || result.success !== true) fail(result && result.message || "The server did not confirm the draft save.");
      await loadWorkspace(selectedProjectId);
      setStatus("Draft saved as version " + result.version_no + ". Previous versions remain unchanged.");
    } catch (error) {
      console.error("[ALBUKHR CORE PREPARATION SAVE]", error);
      showSectionError(sectionId, error && error.message ? error.message : "Draft save failed.");
      setStatus(error && error.message ? error.message : "Draft save failed.", true);
    } finally {
      busy = false;
    }
  }

  async function submitSection(sectionId, form) {
    if (busy) return;
    try {
      const payload = readPayload(form);
      busy = true;
      setStatus("Saving draft and validating all required fields before submission…");
      const saved = await rpc(RPC.SAVE_DRAFT, { p_section_id: sectionId, p_payload: payload });
      if (!saved || saved.success !== true) fail(saved && saved.message || "The server did not confirm the draft save.");
      const submitted = await rpc(RPC.SUBMIT, { p_section_id: sectionId });
      if (!submitted || submitted.success !== true) fail(submitted && submitted.message || "The server did not confirm submission.");
      await loadWorkspace(selectedProjectId);
      setStatus("Section submitted for independent review. Submitted version " + submitted.version_no + " is immutable.");
    } catch (error) {
      console.error("[ALBUKHR CORE PREPARATION SUBMIT]", error);
      showSectionError(sectionId, error && error.message ? error.message : "Section submission failed.");
      setStatus(error && error.message ? error.message : "Section submission failed.", true);
      try { await loadWorkspace(selectedProjectId); } catch (_) { /* Keep the original error visible. */ }
    } finally {
      busy = false;
    }
  }

  async function submitReview(versionId, decision) {
    if (busy) return;
    let rationale = null;
    if (decision === "changes_required") {
      rationale = window.prompt("Explain the required changes (at least 10 characters):", "");
      if (rationale === null) return;
      rationale = String(rationale).trim();
      if (rationale.length < 10 || rationale.length > 2000) {
        setStatus("A review reason between 10 and 2,000 characters is required.", true);
        return;
      }
    } else if (!window.confirm("Approve this exact submitted version under your assigned reviewer authority?")) {
      return;
    }

    busy = true;
    setStatus("Submitting independent review decision to the Mainnet security layer…");
    try {
      const result = await rpc(RPC.REVIEW, {
        p_section_version_id: versionId,
        p_decision: decision,
        p_rationale: rationale
      });
      if (!result || result.success !== true) fail(result && result.message || "The server did not confirm the review decision.");
      await loadWorkspace(selectedProjectId);
      setStatus(result.message || "Independent review recorded.");
    } catch (error) {
      console.error("[ALBUKHR CORE PREPARATION REVIEW]", error);
      setStatus(error && error.message ? error.message : "Review decision failed.", true);
    } finally {
      busy = false;
    }
  }

  async function initialize() {
    try {
      assertMainnet();
      adminAuth = window.AlbukhrSupabaseAdminAuth;
      if (!adminAuth) fail("ALBUKHR Admin Auth Core is unavailable.");
      await adminAuth.init();
      adminContext = await adminAuth.requireAdmin({ redirect: false, preserveSessionOnContextError: true });
      if (!adminContext) {
        window.location.replace(LOGIN_URL);
        return;
      }
      if (adminContext.is_admin !== true || String(adminContext.status || "").toLowerCase() !== "active") {
        fail("An active ALBUKHR Admin account is required.");
      }
      const mfa = await adminAuth.ensureMfa();
      if (adminContext.mfa_required !== false && !mfa?.verified) {
        window.location.replace(MFA_URL);
        return;
      }
      const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assurance.error) throw assurance.error;
      if (!assurance.data || String(assurance.data.currentLevel || "").toLowerCase() !== "aal2") {
        window.location.replace(MFA_URL);
        return;
      }

      text($("securityState"), "AUTHENTICATED · AAL2");
      $("refreshButton").addEventListener("click", refreshAll);
      $("projectPicker").addEventListener("change", async (event) => {
        const nextId = String(event.target.value || "");
        if (!projectRecords.some((project) => project.project_id === nextId)) return;
        try {
          setStatus("Loading the selected authorized Core Project…");
          await loadWorkspace(nextId);
          setStatus("Selected Core Project preparation loaded.");
        } catch (error) {
          setStatus(error && error.message ? error.message : "Project load failed.", true);
        }
      });
      $("logoutButton").addEventListener("click", async () => {
        $("logoutButton").disabled = true;
        try { await adminAuth.signOut(); }
        finally { window.location.replace(LOGIN_URL); }
      });
      await refreshAll();
    } catch (error) {
      console.error("[ALBUKHR CORE PREPARATION INIT]", error);
      if (/mfa|aal2|factor|authenticator/i.test(String(error && error.message || error))) {
        window.location.replace(MFA_URL);
        return;
      }
      text($("securityState"), "ACCESS UNAVAILABLE");
      $("deniedPanel").classList.remove("hidden");
      text($("deniedMessage"), error && error.message ? error.message : "Preparation access could not be verified.");
      setStatus(error && error.message ? error.message : "Preparation access could not be verified.", true);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})(window, document);
