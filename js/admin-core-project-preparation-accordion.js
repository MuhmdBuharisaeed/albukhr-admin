/* ALBUKHR Project Preparation — collapsible step panels.
 * UI-only enhancement: does not change form controls, RPC calls or workflow state.
 */
(function (window, document) {
  "use strict";

  function initializeAccordion() {
    const host = document.getElementById("sectionsList");
    if (!host || typeof window.MutationObserver !== "function") return;

    let stepNumber = 0;

    function closeCard(card) {
      if (!card || !card.classList.contains("section-card")) return;
      const toggle = card.querySelector(":scope > .section-step-toggle");
      const body = card.querySelector(":scope > .section-body");
      card.classList.remove("is-open");
      if (toggle) toggle.setAttribute("aria-expanded", "false");
      if (body) body.hidden = true;
    }

    function enhanceCard(card) {
      if (!(card instanceof HTMLElement) ||
          !card.classList.contains("section-card") ||
          card.dataset.accordionReady === "true") return;

      const oldHead = card.querySelector(":scope > .section-card-head");
      const body = card.querySelector(":scope > .section-body");
      if (!oldHead || !body) return;

      stepNumber += 1;
      const currentStep = stepNumber;
      const titleNode = oldHead.querySelector("h3");
      const descriptionNode = oldHead.querySelector("p");
      const metaNode = oldHead.querySelector(".section-meta");
      const statusNode = oldHead.querySelector(".section-status");
      const fieldCount = card.querySelectorAll(".field-grid > .field").length;

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "section-step-toggle";
      toggle.id = "core-preparation-step-toggle-" + currentStep;
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", "core-preparation-step-panel-" + currentStep);

      const stepLabel = document.createElement("span");
      stepLabel.className = "section-step-number";
      stepLabel.setAttribute("aria-hidden", "true");
      stepLabel.textContent = "STEP " + String(currentStep).padStart(2, "0");

      const main = document.createElement("span");
      main.className = "section-toggle-main";

      const titleRow = document.createElement("span");
      titleRow.className = "section-toggle-title-row";

      const title = document.createElement("span");
      title.className = "section-toggle-title";
      title.setAttribute("role", "heading");
      title.setAttribute("aria-level", "3");
      title.textContent = titleNode ? titleNode.textContent : "Preparation step " + currentStep;
      titleRow.appendChild(title);
      if (statusNode) titleRow.appendChild(statusNode);

      const description = document.createElement("span");
      description.className = "section-toggle-description";
      description.textContent = descriptionNode ? descriptionNode.textContent : "Select to open this preparation step.";

      main.append(titleRow, description);

      if (metaNode && metaNode.children.length) {
        const meta = document.createElement("span");
        meta.className = "section-meta";
        while (metaNode.firstChild) meta.appendChild(metaNode.firstChild);
        main.appendChild(meta);
      }

      const detailHint = document.createElement("span");
      detailHint.className = "section-toggle-detail";
      detailHint.textContent = fieldCount
        ? fieldCount + (fieldCount === 1 ? " field" : " fields") + " • Open to complete"
        : "Open to view details and review";

      const indicator = document.createElement("span");
      indicator.className = "section-toggle-indicator";
      indicator.setAttribute("aria-hidden", "true");

      toggle.append(stepLabel, main, detailHint, indicator);
      body.id = "core-preparation-step-panel-" + currentStep;
      body.hidden = true;
      body.setAttribute("role", "region");
      body.setAttribute("aria-labelledby", toggle.id);

      oldHead.replaceWith(toggle);
      card.classList.remove("is-open");
      card.dataset.accordionReady = "true";

      toggle.addEventListener("click", function () {
        const willOpen = !card.classList.contains("is-open");

        // One expanded step at a time keeps the workspace compact, especially on mobile.
        host.querySelectorAll(".section-card.is-open").forEach(function (openCard) {
          if (openCard !== card) closeCard(openCard);
        });

        card.classList.toggle("is-open", willOpen);
        toggle.setAttribute("aria-expanded", willOpen ? "true" : "false");
        body.hidden = !willOpen;
      });
    }

    function enhanceAll() {
      host.querySelectorAll(".section-card").forEach(enhanceCard);
    }

    const observer = new MutationObserver(enhanceAll);
    observer.observe(host, { childList: true, subtree: true });
    enhanceAll();
    // Enable collapsed styling only after the accordion enhancement is active.
    document.body.classList.add("preparation-accordion-ready");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeAccordion, { once: true });
  } else {
    initializeAccordion();
  }
})(window, document);
