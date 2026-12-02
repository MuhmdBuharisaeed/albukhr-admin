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
    REVIEW: "review_core_project_preparation_section",
    REGISTER_EVIDENCE: "register_core_project_preparation_evidence",
    ADMIN_DIRECTORY: "get_core_project_preparation_admin_directory",
    REVIEWER_ASSIGNMENTS: "get_core_project_preparation_reviewer_assignments",
    REQUEST_ENGINEERING_REVIEWER_CHANGE: "request_core_project_preparation_reviewer_change",
    APPROVE_ENGINEERING_REVIEWER_CHANGE: "approve_core_project_preparation_reviewer_change",
    REJECT_ENGINEERING_REVIEWER_CHANGE: "reject_core_project_preparation_reviewer_change",
    REQUEST_FINANCIAL_ROLE_CHANGE: "request_financial_control_role_change",
    APPROVE_FINANCIAL_ROLE_CHANGE: "approve_financial_control_role_change",
    REJECT_FINANCIAL_ROLE_CHANGE: "reject_financial_control_role_change"
  });
  const EVIDENCE_BUCKET = "core-project-preparation-evidence";
  const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
  const EVIDENCE_MIME_TO_EXTENSION = Object.freeze({
    "application/pdf": "pdf",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "text/csv": "csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx"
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
  let adminDirectory = [];
  let reviewerManagementRequest = 0;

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

  function createElement(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined && value !== null) node.textContent = String(value);
    return node;
  }

  function safeRandomUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") fail("Secure browser randomness is unavailable.");
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
  }

  async function sha256File(file) {
    if (!window.crypto || !window.crypto.subtle || typeof window.crypto.subtle.digest !== "function") {
      fail("This browser cannot calculate the evidence SHA-256 digest. Use a modern secure browser.");
    }
    const buffer = await file.arrayBuffer();
    const digest = await window.crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function renderEvidenceLinks(container, evidence) {
    const items = Array.isArray(evidence) ? evidence : [];
    if (!items.length) {
      container.appendChild(createElement("p", "evidence-empty", "No evidence files are attached to this version."));
      return;
    }
    const list = createElement("div", "evidence-list");
    container.appendChild(list);
    for (const item of items) {
      const row = createElement("div", "evidence-item");
      row.appendChild(createElement("b", "", item.display_name || "Evidence file"));
      const meta = createElement("span", "", [item.evidence_type, item.mime_type, Number(item.size_bytes || 0).toLocaleString()+" bytes"].filter(Boolean).join(" · "));
      row.appendChild(meta);
      const linkState = createElement("span", "evidence-link-state", "Preparing secure file link…");
      row.appendChild(linkState);
      list.appendChild(row);
      try {
        const response = await client.storage.from(EVIDENCE_BUCKET).createSignedUrl(String(item.storage_path || ""), 120);
        if (response.error) throw response.error;
        const signedUrl = response.data && response.data.signedUrl;
        if (!signedUrl) throw new Error("Storage returned no signed URL.");
        const link = createElement("a", "evidence-file-link", "Open private evidence (expires in 2 minutes)");
        link.href = signedUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        linkState.replaceWith(link);
      } catch (error) {
        console.warn("[ALBUKHR CORE EVIDENCE SIGNED URL]", error);
        linkState.textContent = "Private file access is unavailable for this Admin or version.";
        linkState.classList.add("error");
      }
    }
  }

  function createEvidencePanel(section, currentVersion, editable) {
    const panel = createElement("div", "evidence-panel");
    panel.appendChild(createElement("h4", "", "Private project evidence"));
    const evidence = Array.isArray(currentVersion && currentVersion.evidence) ? currentVersion.evidence : [];
    void renderEvidenceLinks(panel, evidence);

    const canUpload = Boolean(editable && currentVersion && currentVersion.version_state === "draft" &&
      String(currentVersion.created_by || "") === String(adminContext && adminContext.user_id || ""));
    if (!canUpload) {
      const note = currentVersion
        ? "Evidence is locked with this immutable version. Create a new draft to attach additional evidence."
        : "Save a draft first. Evidence uploads can only be attached to a saved draft version.";
      panel.appendChild(createElement("p", "evidence-help", note));
      return panel;
    }

    const controls = createElement("div", "evidence-upload-grid");
    const typeWrap = createElement("div", "field");
    const typeLabel = createElement("label", "", "Evidence category");
    const typeSelect = document.createElement("select");
    typeSelect.className = "evidence-type-select";
    typeSelect.innerHTML = [
      ["business_registration","Business registration"],["business_plan","Business plan"],
      ["financial_forecast","Financial forecast"],["asset_valuation","Asset valuation"],
      ["supplier_quote","Supplier quotation"],["permits_licenses","Permits / licences"],
      ["risk_register","Risk register"],["technical_architecture","Technical architecture"],
      ["security_test","Security test"],["investor_disclosure","Investor disclosure"],
      ["reserve_calculation","Reserve calculation"],["treasury_reference","Treasury reference"],
      ["other","Other supporting evidence"]
    ].map(([value,label]) => '<option value="'+value+'">'+label+'</option>').join("");
    typeWrap.append(typeLabel, typeSelect);

    const fileWrap = createElement("div", "field");
    const fileLabel = createElement("label", "", "Choose evidence file (maximum 10 MiB)");
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,application/pdf,image/png,image/jpeg,image/webp,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    fileInput.className = "evidence-file-input";
    fileWrap.append(fileLabel, fileInput);
    controls.append(typeWrap, fileWrap);
    panel.appendChild(controls);

    const actions = createElement("div", "section-actions");
    const upload = createElement("button", "primary-button", "Upload and register evidence");
    upload.type = "button";
    upload.addEventListener("click", () => uploadEvidence(
      section.id, section.section_code, currentVersion.id, fileInput, typeSelect, upload
    ));
    actions.appendChild(upload);
    panel.appendChild(actions);
    panel.appendChild(createElement("p", "evidence-help", "Private storage only. Upload is non-overwriting. The browser computes SHA-256; the database records the client-calculated digest but does not independently recompute file bytes."));
    return panel;
  }

  async function uploadEvidence(sectionId, sectionCode, versionId, fileInput, typeSelect, button) {
    if (busy) return;
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
      setStatus("Choose an evidence file before uploading.", true);
      return;
    }
    const extension = EVIDENCE_MIME_TO_EXTENSION[String(file.type || "").toLowerCase()];
    if (!extension) {
      setStatus("This file MIME type is not supported. Use PDF, PNG, JPEG, WEBP, CSV or XLSX.", true);
      return;
    }
    if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_EVIDENCE_BYTES) {
      setStatus("Evidence file must be between 1 byte and 10 MiB.", true);
      return;
    }
    const projectId = String(workspace && workspace.project && workspace.project.id || "");
    if (!projectId || !selectedProjectId || projectId !== selectedProjectId) {
      setStatus("Selected project scope changed. Refresh the workspace before uploading.", true);
      return;
    }

    const objectId = safeRandomUuid();
    const path = "mainnet/" + projectId + "/" + sectionCode + "/" + versionId + "/" + objectId + "." + extension;
    let uploaded = false;
    busy = true;
    if (button) button.disabled = true;
    setStatus("Calculating evidence digest and uploading to the private Core bucket…");
    try {
      const digest = await sha256File(file);
      const uploadResult = await client.storage.from(EVIDENCE_BUCKET).upload(path, file, {
        cacheControl: "3600",
        contentType: file.type,
        upsert: false,
        metadata: { content_sha256: digest, digest_source: "browser_subtle_crypto_client_claim_not_server_recomputed" }
      });
      if (uploadResult.error) throw uploadResult.error;
      uploaded = true;

      const registered = await rpc(RPC.REGISTER_EVIDENCE, {
        p_section_id: sectionId,
        p_evidence_type: String(typeSelect && typeSelect.value || "other"),
        p_display_name: String(file.name || "Evidence file").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 240),
        p_storage_path: path,
        p_content_sha256: digest
      });
      if (!registered || registered.success !== true) fail(registered && registered.message || "Evidence registration was not confirmed.");
      uploaded = false;
      if (fileInput) fileInput.value = "";
      await loadWorkspace(selectedProjectId);
      setStatus("Evidence uploaded and registered to the current draft version. Previous versions remain immutable.");
    } catch (error) {
      console.error("[ALBUKHR CORE EVIDENCE UPLOAD]", error);
      if (uploaded) {
        try {
          const cleanup = await client.storage.from(EVIDENCE_BUCKET).remove([path]);
          if (cleanup.error) console.warn("[ALBUKHR CORE EVIDENCE ORPHAN CLEANUP]", cleanup.error);
        } catch (cleanupError) {
          console.warn("[ALBUKHR CORE EVIDENCE ORPHAN CLEANUP]", cleanupError);
        }
      }
      setStatus(error && error.message ? error.message : "Evidence upload failed.", true);
    } finally {
      busy = false;
      if (button) button.disabled = false;
    }
  }

  function canonicalJson(value) {
    if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
    if (value && typeof value === "object") {
      return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
    }
    return JSON.stringify(value);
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
    body.appendChild(createEvidencePanel(section, current, editable));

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
    if (isSuperAdmin()) {
      void loadReviewerManagement(selectedProjectId);
    } else if ($("reviewerAdminPanel")) {
      $("reviewerAdminPanel").classList.add("hidden");
    }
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
      const currentSection = (workspace && workspace.preparation && workspace.preparation.sections || [])
        .find((item) => String(item.id) === String(sectionId));
      const currentVersion = currentSection && currentSection.current_version;
      const samePayload = Boolean(currentVersion && currentVersion.version_state === "draft" &&
        canonicalJson(currentVersion.payload || {}) === canonicalJson(payload));
      const attachedEvidence = Array.isArray(currentVersion && currentVersion.evidence) ? currentVersion.evidence : [];
      busy = true;
      setStatus("Validating the current draft and preparing immutable submission…");
      if (!samePayload) {
        if (attachedEvidence.length) {
          fail("You changed section fields after uploading evidence. Save this new draft, then upload the evidence again to the new version before submitting. The older evidence remains attached to its earlier immutable version.");
        }
        const saved = await rpc(RPC.SAVE_DRAFT, { p_section_id: sectionId, p_payload: payload });
        if (!saved || saved.success !== true) fail(saved && saved.message || "The server did not confirm the draft save.");
      }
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

  function isSuperAdmin() {
    return Array.isArray(adminContext && adminContext.roles) && adminContext.roles.includes("super_admin");
  }

  function setReviewerStatus(message, isError) {
    const node = $("reviewerAdminStatus");
    if (!node) return;
    node.textContent = String(message || "");
    node.classList.toggle("error", Boolean(isError));
  }

  function renderReviewerAssignmentList(container, items, kind) {
    if (!container) return;
    container.replaceChildren();
    if (!items || !items.length) {
      container.appendChild(createElement("p", "evidence-empty", "No " + (kind === "pending" ? "pending requests" : "active reviewer appointments") + " for this project."));
      return;
    }
    items.forEach((item) => {
      const row = createElement("div", "reviewer-assignment-item");
      const name = item.target_email_snapshot || ("Admin …" + String(item.target_admin_user_id || "").slice(-8));
      const authority = prettyState(item.authority_code || item.role_code);
      const heading = createElement("b", "", authority + " · " + name);
      const detail = createElement("span", "", kind === "pending"
        ? prettyState(item.request_type) + " · " + prettyState(item.authorization_mode) + " · requested " + new Date(item.requested_at).toLocaleString()
        : "Assigned " + (item.granted_at ? new Date(item.granted_at).toLocaleDateString() : "") + " · " + prettyState(item.authorization_mode || "engineering security grant"));
      row.append(heading, detail);
      if (item.grant_reason) row.appendChild(createElement("p", "", item.grant_reason));
      if (kind === "active") {
        const revoke = createElement("button", "danger-button", "Revoke appointment");
        revoke.type = "button";
        revoke.addEventListener("click", () => revokeReviewer(item));
        row.appendChild(revoke);
      } else {
        const actions = createElement("div", "review-actions");
        const approve = createElement("button", "primary-button", "Approve request");
        approve.type = "button";
        approve.addEventListener("click", async () => {
          if (!window.confirm("Approve this reviewer role request as the second independent Super Admin?")) return;
          try {
            const approveRpc = item.request_family === "engineering_security"
              ? RPC.APPROVE_ENGINEERING_REVIEWER_CHANGE
              : RPC.APPROVE_FINANCIAL_ROLE_CHANGE;
            const result = await rpc(approveRpc, { p_request_id: item.request_id });
            if (!result || result.success !== true) fail(result && result.message || "Role request approval was not confirmed.");
            setReviewerStatus("Reviewer appointment change approved and recorded in the Mainnet authorization history.");
            await loadReviewerManagement(selectedProjectId);
          } catch (error) {
            setReviewerStatus(error && error.message ? error.message : "Unable to approve reviewer request.", true);
          }
        });
        const reject = createElement("button", "danger-button", "Reject request");
        reject.type = "button";
        reject.addEventListener("click", async () => {
          const reason = window.prompt("Rejection reason (10–2,000 characters):", "");
          if (reason === null) return;
          if (reason.trim().length < 10 || reason.trim().length > 2000) {
            setReviewerStatus("A rejection reason between 10 and 2,000 characters is required.", true);
            return;
          }
          try {
            const rejectRpc = item.request_family === "engineering_security"
              ? RPC.REJECT_ENGINEERING_REVIEWER_CHANGE
              : RPC.REJECT_FINANCIAL_ROLE_CHANGE;
            const result = await rpc(rejectRpc, {
              p_request_id: item.request_id,
              p_rejection_reason: reason.trim()
            });
            if (!result || result.success !== true) fail(result && result.message || "Role request rejection was not confirmed.");
            setReviewerStatus("Reviewer role request rejected and recorded.");
            await loadReviewerManagement(selectedProjectId);
          } catch (error) {
            setReviewerStatus(error && error.message ? error.message : "Unable to reject reviewer request.", true);
          }
        });
        actions.append(approve, reject);
        row.appendChild(actions);
        row.appendChild(createElement("p", "", "Reason: " + String(item.reason || "Not provided")));
      }
      container.appendChild(row);
    });
  }

  async function loadReviewerManagement(projectId) {
    if (!isSuperAdmin() || !$("reviewerAdminPanel")) return;
    const requestId = ++reviewerManagementRequest;
    $("reviewerAdminPanel").classList.remove("hidden");
    setReviewerStatus("Loading Super Admin reviewer controls…");
    try {
      const [directory, assignments] = await Promise.all([
        adminDirectory.length ? Promise.resolve({ success: true, admins: adminDirectory }) : rpc(RPC.ADMIN_DIRECTORY),
        rpc(RPC.REVIEWER_ASSIGNMENTS, { p_project_id: projectId })
      ]);
      if (requestId !== reviewerManagementRequest) return;
      if (!directory || directory.success !== true || !Array.isArray(directory.admins)) fail("The Super Admin Admin directory is unavailable.");
      if (!assignments || assignments.success !== true || !assignments.project ||
          String(assignments.project.id) !== String(projectId)) fail("The reviewer assignment response did not match the selected Core Project.");
      adminDirectory = directory.admins;
      const select = $("reviewerAdminSelect");
      const previous = select.value;
      select.replaceChildren();
      adminDirectory.forEach((admin) => {
        const option = document.createElement("option");
        option.value = String(admin.user_id);
        const roles = Array.isArray(admin.roles) ? admin.roles.map(prettyState).join(", ") : "Admin";
        option.textContent = String(admin.email_snapshot || ("Admin …" + String(admin.user_id).slice(-8))) + " · " + roles;
        select.appendChild(option);
      });
      if (adminDirectory.some((admin) => String(admin.user_id) === previous)) select.value = previous;
      select.disabled = !adminDirectory.length;
      $("appointReviewerButton").disabled = !adminDirectory.length;
      renderReviewerAssignmentList($("activeReviewerAssignments"), [
        ...(assignments.financial_assignments || []),
        ...(assignments.engineering_assignments || [])
      ], "active");
      renderReviewerAssignmentList($("pendingReviewerRequests"), assignments.pending_requests || [
        ...(assignments.pending_financial_requests || []),
        ...(assignments.pending_engineering_requests || [])
      ], "pending");
      setReviewerStatus(adminDirectory.length
        ? "Reviewer assignments are scoped to " + assignments.project.project_code + ". Appointment or revocation is executed only through the applicable Super Admin-controlled request workflow."
        : "There are no other active MFA-enrolled Admin accounts available for reviewer appointment.", false);
    } catch (error) {
      if (requestId !== reviewerManagementRequest) return;
      console.error("[ALBUKHR CORE REVIEWER MANAGEMENT]", error);
      setReviewerStatus(error && error.message ? error.message : "Reviewer management is unavailable.", true);
    }
  }

  async function appointReviewer() {
    if (!isSuperAdmin() || busy) return;
    const targetUserId = String($("reviewerAdminSelect").value || "");
    const authority = String($("reviewerAuthoritySelect").value || "");
    const reason = String($("reviewerAppointmentReason").value || "").trim();
    if (!targetUserId) return setReviewerStatus("Select an active Admin account.", true);
    if (reason.length < 10 || reason.length > 2000) return setReviewerStatus("Enter an appointment reason between 10 and 2,000 characters.", true);
    if (!selectedProjectId || !["finance_treasury","risk_compliance","governance","engineering_security"].includes(authority)) {
      return setReviewerStatus("Reviewer authority or Core Project scope is invalid.", true);
    }
    if (!window.confirm("Appoint this Admin as " + prettyState(authority) + " reviewer for the selected Core Project?")) return;
    busy = true;
    $("appointReviewerButton").disabled = true;
    setReviewerStatus("Submitting project-scoped reviewer appointment to the Mainnet Super Admin control…");
    try {
      let result;
      if (authority === "engineering_security") {
        result = await rpc(RPC.REQUEST_ENGINEERING_REVIEWER_CHANGE, {
          p_request_type: "grant",
          p_project_id: selectedProjectId,
          p_target_admin_user_id: targetUserId,
          p_target_grant_id: null,
          p_reason: reason
        });
      } else {
        result = await rpc(RPC.REQUEST_FINANCIAL_ROLE_CHANGE, {
          p_request_type: "grant",
          p_target_user_id: targetUserId,
          p_role_code: authority,
          p_scope_type: "project",
          p_project_id: selectedProjectId,
          p_target_grant_id: null,
          p_reason: reason
        });
      }
      if (!result || result.success !== true) fail(result && result.message || "Reviewer appointment was not confirmed.");
      $("reviewerAppointmentReason").value = "";
      const status = result.status === "pending_second_approval"
        ? "Reviewer appointment is pending approval by a different Super Admin."
        : "Reviewer appointment was recorded under the single-Super-Admin governance rule.";
      setReviewerStatus(status);
      await loadReviewerManagement(selectedProjectId);
    } catch (error) {
      console.error("[ALBUKHR CORE REVIEWER APPOINTMENT]", error);
      setReviewerStatus(error && error.message ? error.message : "Reviewer appointment failed.", true);
    } finally {
      busy = false;
      $("appointReviewerButton").disabled = !adminDirectory.length;
    }
  }

  async function revokeReviewer(item) {
    if (!isSuperAdmin() || busy) return;
    const authority = String(item.authority_code || item.role_code || "");
    const reason = window.prompt("Reason for revoking this reviewer appointment (10–2,000 characters):", "");
    if (reason === null) return;
    if (reason.trim().length < 10 || reason.trim().length > 2000) {
      setReviewerStatus("A revocation reason between 10 and 2,000 characters is required.", true);
      return;
    }
    if (!window.confirm("Revoke " + prettyState(authority) + " reviewer authority for this Core Project?")) return;
    busy = true;
    try {
      let result;
      if (authority === "engineering_security") {
        result = await rpc(RPC.REQUEST_ENGINEERING_REVIEWER_CHANGE, {
          p_request_type: "revoke",
          p_project_id: selectedProjectId,
          p_target_admin_user_id: item.target_admin_user_id,
          p_target_grant_id: item.grant_id,
          p_reason: reason.trim()
        });
      } else {
        result = await rpc(RPC.REQUEST_FINANCIAL_ROLE_CHANGE, {
          p_request_type: "revoke",
          p_target_user_id: item.target_admin_user_id,
          p_role_code: authority,
          p_scope_type: "project",
          p_project_id: selectedProjectId,
          p_target_grant_id: item.grant_id,
          p_reason: reason.trim()
        });
      }
      if (!result || result.success !== true) fail(result && result.message || "Reviewer revocation was not confirmed.");
      setReviewerStatus(result.status === "pending_second_approval"
        ? "Reviewer revocation is pending approval by a different Super Admin."
        : "Reviewer appointment revoked under the Super Admin governance rule.");
      await loadReviewerManagement(selectedProjectId);
    } catch (error) {
      setReviewerStatus(error && error.message ? error.message : "Reviewer revocation failed.", true);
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
      $("appointReviewerButton")?.addEventListener("click", appointReviewer);
      $("refreshReviewersButton")?.addEventListener("click", () => loadReviewerManagement(selectedProjectId));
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
