/*
 * ALBUKHR Mainnet Core Section 11 — server-verified disclosure upload UI.
 * Additive companion to admin-core-project-preparation.js.
 *
 * The existing Core Admin permission model and preparation RPC workflow remain
 * authoritative. This file only renders and operates the two server-verified
 * Section 11 PDF controls. It does not create roles, drafts, or submissions.
 */
(function (window, document) {
  "use strict";

  const MAINNET = "mainnet";
  const SCHEMA = "albukhr_security";
  const SECTION_CODE = "staking_terms";
  const API_BASE = "https://albukhr-api.onrender.com/api";
  const MAX_BYTES = 10 * 1024 * 1024;
  const DOCUMENTS = Object.freeze([
    { type: "investor_disclosure", label: "Investor Disclosure" },
    { type: "consent_terms", label: "Investor Consent Terms" }
  ]);

  const fileState = new Map();
  const idempotencyKeys = new Map();
  let decorateQueued = false;
  let submitReplayButton = null;
  let uploadBusy = false;

  function clean(value) {
    return String(value == null ? "" : value).trim();
  }

  function mainnetClient() {
    const env = window.ALBukhrEnvironment;
    const core = window.ALBUKHR_SUPABASE;
    if (!env || typeof env.isKnown !== "function" || typeof env.isMainnet !== "function" ||
        !env.isKnown() || !env.isMainnet()) {
      throw new Error("Core Disclosure upload is available only on the approved Mainnet Admin host.");
    }
    if (!core || !core.client || clean(core.network).toLowerCase() !== MAINNET ||
        clean(core.environment).toLowerCase() !== MAINNET) {
      throw new Error("The Admin Supabase Core is not connected to Mainnet.");
    }
    return core.client;
  }

  function normalize(value) {
    return Array.isArray(value) ? (value[0] || null) : value;
  }

  async function rpc(name, args) {
    const response = await mainnetClient().schema(SCHEMA).rpc(name, args || {});
    if (response.error) throw response.error;
    return normalize(response.data);
  }

  function activeProjectId() {
    const picker = document.getElementById("projectPicker");
    return clean(picker && picker.value);
  }

  async function getSectionContext(projectId) {
    if (!projectId) throw new Error("Select an authorized Mainnet Core Project first.");
    const result = await rpc("get_core_project_preparation_workspace", { p_project_id: projectId });
    if (!result || result.authorized !== true || !result.project || !result.preparation ||
        clean(result.network).toLowerCase() !== MAINNET ||
        clean(result.project.network).toLowerCase() !== MAINNET ||
        clean(result.project.project_type).toLowerCase() !== "core" ||
        clean(result.project.id) !== projectId) {
      throw new Error("Mainnet Core Section 11 access could not be verified.");
    }
    const section = (result.preparation.sections || []).find((item) => clean(item.section_code) === SECTION_CODE);
    if (!section) throw new Error("Section 11 was not returned by the authorized workspace.");
    return { workspace: result, section };
  }

  async function currentSession() {
    const auth = window.AlbukhrSupabaseAdminAuth;
    if (!auth || typeof auth.getSession !== "function") throw new Error("ALBUKHR Admin Auth is unavailable.");
    const session = await auth.getSession();
    if (!session || !session.user || !clean(session.access_token)) {
      throw new Error("Your Admin session has expired. Sign in again.");
    }
    return session;
  }

  async function sha256(file) {
    if (!window.crypto || !window.crypto.subtle || typeof window.crypto.subtle.digest !== "function") {
      throw new Error("This browser cannot calculate SHA-256. Use a modern browser on the secure Admin site.");
    }
    const data = await file.arrayBuffer();
    const hash = await window.crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") {
      throw new Error("Secure random ID generation is unavailable.");
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function fileKey(projectId, type) {
    return projectId + ":" + type;
  }

  function linkageFromValues(values) {
    return {
      investor_disclosure: { sha256: values.investor_disclosure },
      consent_terms: { sha256: values.consent_terms }
    };
  }

  function parseLinkage(value) {
    let parsed;
    try { parsed = JSON.parse(String(value || "")); }
    catch (_) { return null; }
    const investor = clean(parsed && parsed.investor_disclosure && parsed.investor_disclosure.sha256).toLowerCase();
    const consent = clean(parsed && parsed.consent_terms && parsed.consent_terms.sha256).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(investor) || !/^[a-f0-9]{64}$/.test(consent)) return null;
    return { investor_disclosure: investor, consent_terms: consent };
  }

  function attachedEvidence(version) {
    return Array.isArray(version && version.evidence) ? version.evidence : [];
  }

  function matchingEvidence(version, type, digest) {
    return attachedEvidence(version).some((item) =>
      clean(item.evidence_type).toLowerCase() === type &&
      clean(item.content_sha256).toLowerCase() === digest
    );
  }

  function make(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined && value !== null) node.textContent = String(value);
    return node;
  }

  function showStatus(panel, message, isError) {
    const status = panel && panel.querySelector("[data-core-disclosure-status]");
    if (status) {
      status.textContent = clean(message);
      status.classList.toggle("error", Boolean(isError));
    }
  }

  function setPageStatus(message, isError) {
    const status = document.getElementById("pageStatus");
    if (!status) return;
    status.textContent = clean(message);
    status.className = "page-status" + (isError ? " error" : "");
  }

  function renderFileDetails(host, record) {
    host.replaceChildren();
    if (!record) {
      host.textContent = "No PDF selected in this page session.";
      return;
    }
    host.appendChild(make("span", "core-disclosure-file-name",
      record.name + " · " + Number(record.size).toLocaleString() + " bytes"));
    host.appendChild(make("code", "core-disclosure-hash", record.sha256 || "Calculating SHA-256…"));
  }

  function populateLinkageIfReady(projectId, panel) {
    const investor = fileState.get(fileKey(projectId, "investor_disclosure"));
    const consent = fileState.get(fileKey(projectId, "consent_terms"));
    if (!investor || !consent || !investor.sha256 || !consent.sha256) return false;
    const card = panel.closest(".section-card");
    const field = card && card.querySelector('[data-field-code="disclosure_consent_linkage"]');
    if (!field) return false;
    const linkageText = JSON.stringify(linkageFromValues({
      investor_disclosure: investor.sha256,
      consent_terms: consent.sha256
    }), null, 2);
    field.value = linkageText;
    const upload = panel.querySelector("button");
    const savedVersion = clean(panel.dataset.savedVersionId);
    const savedLinkage = clean(panel.dataset.savedLinkage);
    if (upload) upload.disabled = !(savedVersion && savedLinkage === linkageText);
    showStatus(panel, savedLinkage === linkageText
      ? "Both hashes match the saved draft. The documents can now be uploaded to this exact version."
      : "Both hashes are ready. Save this draft once before uploading the PDFs.", false);
    return true;
  }

  function renderDocumentRow(projectId, doc, panel, editable) {
    const row = make("div", "core-disclosure-doc-row");
    row.dataset.documentType = doc.type;
    row.appendChild(make("h5", "", doc.label));

    const label = make("label", "core-disclosure-file-label", "Choose PDF (maximum 10 MiB)");
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pdf,application/pdf";
    input.disabled = !editable;
    input.setAttribute("aria-label", "Choose " + doc.label + " PDF");
    label.appendChild(input);
    row.appendChild(label);

    const details = make("div", "core-disclosure-file-details");
    details.dataset.documentDetails = doc.type;
    row.appendChild(details);

    const key = fileKey(projectId, doc.type);
    const selected = fileState.get(key);
    renderFileDetails(details, selected || null);

    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const isPdfName = /\.pdf$/i.test(clean(file.name));
      const validMime = !clean(file.type) || clean(file.type).toLowerCase() === "application/pdf";
      if (!isPdfName || !validMime) {
        showStatus(panel, doc.label + " must be a PDF file.", true);
        input.value = "";
        return;
      }
      if (!Number.isFinite(file.size) || file.size < 16 || file.size > MAX_BYTES) {
        showStatus(panel, doc.label + " must be between 16 bytes and 10 MiB.", true);
        input.value = "";
        return;
      }

      const record = { file, name: clean(file.name), size: file.size, sha256: null };
      fileState.set(key, record);
      renderFileDetails(details, record);
      showStatus(panel, "Calculating SHA-256 for " + doc.label + "…", false);
      try {
        const digest = await sha256(file);
        if (fileState.get(key) !== record) return;
        record.sha256 = digest;
        renderFileDetails(details, record);
        populateLinkageIfReady(projectId, panel);
        showStatus(panel, doc.label + " SHA-256 calculated. Select and calculate the other PDF as well.", false);
      } catch (error) {
        fileState.delete(key);
        renderFileDetails(details, null);
        showStatus(panel, error && error.message || "SHA-256 calculation failed.", true);
      }
    });

    return row;
  }

  function buildPanel(projectId, section, card) {
    const old = card.querySelector(".core-disclosure-upload-panel");
    if (old) old.remove();

    const panel = make("section", "core-disclosure-upload-panel");
    panel.setAttribute("aria-label", "Investor Disclosure and Consent Terms server verification");
    panel.appendChild(make("h4", "", "Investor Disclosure & Consent Documents"));
    panel.appendChild(make("p", "core-disclosure-intro",
      "Attach the final PDFs to Section 11. Their SHA-256 digests are placed in the disclosure linkage field, then the Mainnet API independently recalculates each file hash before registering it."));

    const current = section.current_version || null;
    const form = card.querySelector(".section-form");
    const hasSavePermission = Boolean(form && Array.from(form.querySelectorAll("button"))
      .some((button) => clean(button.textContent).toLowerCase() === "save draft"));
    const editable = hasSavePermission && ["not_started", "draft", "changes_required"].includes(clean(section.section_state));

    const rows = make("div", "core-disclosure-doc-grid");
    DOCUMENTS.forEach((doc) => rows.appendChild(renderDocumentRow(projectId, doc, panel, editable)));
    panel.appendChild(rows);

    const actions = make("div", "core-disclosure-actions");
    const upload = make("button", "primary-button", "Verify and upload both PDFs");
    upload.type = "button";
    upload.addEventListener("click", () => uploadDocuments(projectId, panel, upload));
    actions.appendChild(upload);
    panel.appendChild(actions);

    panel.appendChild(make("p", "core-disclosure-note",
      "Required sequence: select both PDFs → save Section 11 draft once → upload both PDFs → submit that same draft. Do not save a new draft after upload; a new immutable version requires both documents to be uploaded again."));
    panel.appendChild(make("p", "core-disclosure-status", ""));
    const status = panel.lastElementChild;
    status.dataset.coreDisclosureStatus = "true";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    const evidencePanel = card.querySelector(":scope > .section-body > .evidence-panel");
    const genericGrid = evidencePanel && evidencePanel.querySelector(".evidence-upload-grid");
    if (genericGrid) {
      genericGrid.hidden = true;
      const genericActions = genericGrid.parentElement && genericGrid.parentElement.querySelector(":scope > .section-actions");
      if (genericActions) genericActions.hidden = true;
      const genericHelp = evidencePanel.querySelector(".evidence-help");
      if (genericHelp) genericHelp.hidden = true;
    }

    if (form && form.parentNode) form.parentNode.insertBefore(panel, form.nextSibling);
    else card.querySelector(".section-body")?.appendChild(panel);

    const saved = parseLinkage(current && current.payload && current.payload.disclosure_consent_linkage);
    panel.dataset.savedVersionId = clean(current && current.id);
    panel.dataset.savedLinkage = saved ? JSON.stringify(linkageFromValues(saved), null, 2) : "";
    const allAttached = Boolean(saved &&
      matchingEvidence(current, "investor_disclosure", saved.investor_disclosure) &&
      matchingEvidence(current, "consent_terms", saved.consent_terms));

    if (current && current.version_state === "draft" && allAttached) {
      showStatus(panel, "Both documents are attached to this exact draft version. The Section 11 draft is ready for submission.", false);
      upload.disabled = true;
      upload.textContent = "Both PDFs already verified";
    } else if (!editable || !current || current.version_state !== "draft") {
      showStatus(panel, "Save a new editable Section 11 draft before uploading documents.", false);
      upload.disabled = true;
    } else {
      showStatus(panel, "Select both PDFs and save the draft before uploading.", false);
      upload.disabled = true;
    }

    if (current && current.version_state === "draft" && !allAttached) {
      const bothReady = DOCUMENTS.every((doc) => {
        const item = fileState.get(fileKey(projectId, doc.type));
        return Boolean(item && item.file && item.sha256);
      });
      upload.disabled = !(bothReady && Boolean(saved) &&
        panel.dataset.savedLinkage === JSON.stringify(linkageFromValues(saved), null, 2));
    }
    return panel;
  }

  // Find Section 11 by its stable field code, not by a display title returned
  // from a second schema RPC. This avoids fragile title-text coupling and
  // removes an unnecessary duplicate schema request from the page load path.
  function sectionCardFor() {
    return Array.from(document.querySelectorAll("#sectionsList .section-card")).find((card) =>
      Boolean(card.querySelector('.section-form [data-field-code="disclosure_consent_linkage"]'))
    ) || null;
  }

  async function decorate() {
    const projectId = activeProjectId();
    const card = sectionCardFor();
    if (!projectId || !card) return;
    if (card.dataset.coreDisclosureProject === projectId && card.querySelector(".core-disclosure-upload-panel")) return;

    const context = await getSectionContext(projectId);
    if (card.isConnected !== true || sectionCardFor() !== card || activeProjectId() !== projectId) return;
    card.dataset.coreDisclosureProject = projectId;
    buildPanel(projectId, context.section, card);
  }

  function showLoadError(error) {
    const card = sectionCardFor();
    const message = "Section 11 disclosure controls could not load: " +
      clean(error && error.message || "Mainnet workspace verification failed.") +
      ". Do not use the generic evidence uploader for Investor Disclosure or Consent Terms. Refresh after the Admin connection is stable.";
    if (card) {
      let note = card.querySelector(".core-disclosure-load-error");
      if (!note) {
        note = make("p", "validation-error core-disclosure-load-error", "");
        note.setAttribute("role", "alert");
        const form = card.querySelector(".section-form");
        if (form && form.parentNode) form.parentNode.insertBefore(note, form.nextSibling);
        else card.querySelector(".section-body")?.prepend(note);
      }
      note.textContent = message;
    }
    setPageStatus(message, true);
    console.warn("[ALBUKHR CORE DISCLOSURE UI]", error);
  }

  function scheduleDecorate() {
    if (decorateQueued) return;
    decorateQueued = true;
    Promise.resolve().then(async () => {
      decorateQueued = false;
      try {
        await decorate();
      } catch (error) {
        showLoadError(error);
      }
    });
  }

  function getDisclosureCard() {
    const panel = document.querySelector("#sectionsList .core-disclosure-upload-panel");
    return panel && panel.closest(".section-card");
  }

  function isDisclosureButton(button, textValue) {
    return Boolean(button && clean(button.textContent).toLowerCase() === textValue.toLowerCase());
  }

  function readCurrentLinkage(form) {
    const field = form && form.querySelector('[data-field-code="disclosure_consent_linkage"]');
    return field ? parseLinkage(field.value) : null;
  }

  function buildCurrentLinkage(projectId) {
    const investor = fileState.get(fileKey(projectId, "investor_disclosure"));
    const consent = fileState.get(fileKey(projectId, "consent_terms"));
    if (!investor || !consent || !investor.sha256 || !consent.sha256) return null;
    return JSON.stringify(linkageFromValues({
      investor_disclosure: investor.sha256,
      consent_terms: consent.sha256
    }), null, 2);
  }

  document.addEventListener("click", async (event) => {
    const button = event.target && event.target.closest ? event.target.closest("button") : null;
    if (!button) return;
    const card = getDisclosureCard();
    if (!card || !card.contains(button)) return;

    if (submitReplayButton === button) {
      submitReplayButton = null;
      return;
    }

    if (isDisclosureButton(button, "Save draft")) {
      const projectId = activeProjectId();
      const form = card.querySelector(".section-form");
      const linkageText = buildCurrentLinkage(projectId);
      if (!linkageText) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showStatus(card.querySelector(".core-disclosure-upload-panel"),
          "Select both final PDFs and wait for both SHA-256 digests before saving this new draft.", true);
        return;
      }
      const field = form && form.querySelector('[data-field-code="disclosure_consent_linkage"]');
      if (!field) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showStatus(card.querySelector(".core-disclosure-upload-panel"),
          "The Section 11 disclosure linkage field is missing. No draft was saved.", true);
        return;
      }
      field.value = linkageText;
      showStatus(card.querySelector(".core-disclosure-upload-panel"),
        "Document hashes added to the Section 11 linkage field. Saving the new immutable draft…", false);
      return;
    }

    if (!isDisclosureButton(button, "Submit for review")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const panel = card.querySelector(".core-disclosure-upload-panel");
    if (uploadBusy) {
      showStatus(panel, "Wait for the document upload operation to finish before submitting.", true);
      return;
    }

    button.disabled = true;
    try {
      const projectId = activeProjectId();
      const form = card.querySelector(".section-form");
      const visibleLinkage = readCurrentLinkage(form);
      if (!visibleLinkage) throw new Error("Section 11 must contain valid Investor Disclosure and Consent Terms SHA-256 linkage.");
      const { section } = await getSectionContext(projectId);
      const version = section.current_version;
      if (!version || version.version_state !== "draft") {
        throw new Error("Submit the current saved Section 11 draft, not an older or locked version.");
      }
      const storedLinkage = parseLinkage(version.payload && version.payload.disclosure_consent_linkage);
      if (!storedLinkage || storedLinkage.investor_disclosure !== visibleLinkage.investor_disclosure ||
          storedLinkage.consent_terms !== visibleLinkage.consent_terms) {
        throw new Error("The visible document linkage differs from the saved draft. Save a new draft and upload both PDFs again.");
      }
      if (!matchingEvidence(version, "investor_disclosure", storedLinkage.investor_disclosure) ||
          !matchingEvidence(version, "consent_terms", storedLinkage.consent_terms)) {
        throw new Error("Both server-verified PDFs must be attached to this exact draft version before submission.");
      }
      submitReplayButton = button;
      button.disabled = false;
      button.click();
      return;
    } catch (error) {
      showStatus(panel, error && error.message || "Section 11 submission was blocked by document verification.", true);
      setPageStatus(error && error.message || "Section 11 document verification failed.", true);
    } finally {
      if (submitReplayButton !== button) button.disabled = false;
    }
  }, true);

  async function postDocument(projectId, versionId, doc, record) {
    const key = projectId + ":" + versionId + ":" + doc.type;
    if (!idempotencyKeys.has(key)) idempotencyKeys.set(key, uuid());
    const session = await currentSession();
    const response = await fetch(API_BASE + "/core-projects/" + encodeURIComponent(projectId) +
      "/preparation/" + encodeURIComponent(versionId) + "/disclosure-documents", {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/pdf",
        "Idempotency-Key": idempotencyKeys.get(key),
        "X-Document-Type": doc.type,
        "X-Document-Name": encodeURIComponent(record.name)
      },
      body: record.file,
      cache: "no-store",
      credentials: "omit"
    });

    let payload;
    try { payload = await response.json(); }
    catch (_) { throw new Error("Mainnet API returned an unreadable document verification response."); }
    if (!response.ok || !payload || payload.success !== true) {
      throw new Error(clean(payload && payload.error) || "Mainnet API rejected " + doc.label + ".");
    }
    if (clean(payload.network).toLowerCase() !== MAINNET || !payload.data ||
        clean(payload.data.project_id) !== projectId ||
        clean(payload.data.preparation_section_version_id) !== versionId ||
        clean(payload.data.disclosure_type) !== doc.type ||
        clean(payload.data.content_sha256).toLowerCase() !== record.sha256) {
      throw new Error("Mainnet API verification response did not match the selected project, draft, document type and SHA-256.");
    }
    return payload.data;
  }

  async function uploadDocuments(projectId, panel, button) {
    if (uploadBusy) return;
    uploadBusy = true;
    if (button) button.disabled = true;
    try {
      const { section } = await getSectionContext(projectId);
      const version = section.current_version;
      if (!version || version.version_state !== "draft") {
        throw new Error("Save Section 11 as a draft before uploading these PDFs.");
      }
      if (clean(panel.dataset.savedVersionId) !== clean(version.id)) {
        throw new Error("The displayed upload controls belong to an older draft. Refresh the Section 11 workspace before uploading.");
      }
      const session = await currentSession();
      if (clean(version.created_by) !== clean(session.user.id)) {
        throw new Error("Only the Admin who created this current draft can attach its disclosure documents.");
      }
      const linkage = parseLinkage(version.payload && version.payload.disclosure_consent_linkage);
      if (!linkage) throw new Error("Save the Section 11 draft with both document SHA-256 values before uploading.");

      for (const doc of DOCUMENTS) {
        const digest = linkage[doc.type];
        if (matchingEvidence(version, doc.type, digest)) continue;
        const record = fileState.get(fileKey(projectId, doc.type));
        if (!record || !record.file || !record.sha256) {
          throw new Error("Select both PDFs again in this page session. Missing: " + doc.label + ".");
        }
        if (record.sha256 !== digest) {
          throw new Error(doc.label + " hash does not match the saved Section 11 linkage. Save a new draft before uploading.");
        }
        showStatus(panel, "Sending " + doc.label + " to the Mainnet API for server-side SHA-256 verification…", false);
        await postDocument(projectId, version.id, doc, record);
        record.uploadedVersionId = version.id;
        showStatus(panel, doc.label + " verified and registered. Checking the other document…", false);
      }

      const refreshed = await getSectionContext(projectId);
      const refreshedVersion = refreshed.section.current_version;
      const refreshedLinkage = parseLinkage(refreshedVersion && refreshedVersion.payload && refreshedVersion.payload.disclosure_consent_linkage);
      if (!refreshedVersion || refreshedVersion.id !== version.id || !refreshedLinkage ||
          !matchingEvidence(refreshedVersion, "investor_disclosure", refreshedLinkage.investor_disclosure) ||
          !matchingEvidence(refreshedVersion, "consent_terms", refreshedLinkage.consent_terms)) {
        throw new Error("The API upload finished, but both document records could not yet be confirmed on this exact draft version. Refresh and inspect before submitting.");
      }

      showStatus(panel, "Both PDFs have been server-verified and attached to Section 11 draft version " +
        version.version_no + ". You may now submit this same draft for review.", false);
      setPageStatus("Investor Disclosure and Consent Terms verified by the Mainnet API.", false);
      const refreshButton = document.getElementById("refreshButton");
      if (refreshButton && !refreshButton.disabled) refreshButton.click();
    } catch (error) {
      showStatus(panel, error && error.message || "Document verification failed.", true);
      setPageStatus(error && error.message || "Core disclosure upload failed.", true);
    } finally {
      uploadBusy = false;
      if (button) button.disabled = false;
    }
  }

  function start() {
    const host = document.getElementById("sectionsList");
    if (!host) return;
    const observer = new MutationObserver(scheduleDecorate);
    observer.observe(host, { childList: true, subtree: true });
    scheduleDecorate();
    const picker = document.getElementById("projectPicker");
    if (picker) picker.addEventListener("change", scheduleDecorate);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window, document);
