"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const js = fs.readFileSync(path.join(root, "js", "core-disclosure-upload-ui.js"), "utf8");
const html = fs.readFileSync(path.join(root, "admin-core-project-preparation.html"), "utf8");
const css = fs.readFileSync(path.join(root, "css", "core-disclosure-upload-ui.css"), "utf8");

test("Section 11 UI is Mainnet-only and uses the existing Admin API host", () => {
  assert.match(js, /const MAINNET = "mainnet"/);
  assert.match(js, /https:\/\/albukhr-api\.onrender\.com\/api/);
  assert.match(js, /clean\(result\.project\.project_type\)\.toLowerCase\(\) !== "core"/);
});

test("Section 11 panel is located by stable field code, not display-title matching", () => {
  assert.match(js, /sectionCardFor\(\)/);
  assert.match(js, /data-field-code="disclosure_consent_linkage"/);
  assert.doesNotMatch(js, /get_core_project_preparation_form_schema/);
  assert.doesNotMatch(js, /sectionCardFor\(schemaSection\.title\)/);
});

test("failed disclosure UI decoration is visible and warns against generic evidence upload", () => {
  assert.match(js, /showLoadError\(error\)/);
  assert.match(js, /core-disclosure-load-error/);
  assert.match(js, /Do not use the generic evidence uploader/);
});

test("only the two required disclosure document types are registered by this UI", () => {
  assert.match(js, /type: "investor_disclosure"/);
  assert.match(js, /type: "consent_terms"/);
  assert.match(js, /"Content-Type": "application\/pdf"/);
});

test("raw PDF upload requires bearer authentication, idempotency and document headers", () => {
  assert.match(js, /Authorization: "Bearer " \+ session\.access_token/);
  assert.match(js, /"Idempotency-Key"/);
  assert.match(js, /"X-Document-Type"/);
  assert.match(js, /"X-Document-Name"/);
  assert.match(js, /body: record\.file/);
  assert.match(js, /credentials: "omit"/);
});

test("submission is blocked until both verified evidence hashes match the saved draft", () => {
  assert.match(js, /matchingEvidence\(version, "investor_disclosure"/);
  assert.match(js, /matchingEvidence\(version, "consent_terms"/);
  assert.match(js, /Submit the current saved Section 11 draft/);
});

test("HTML loads the additive disclosure UI and stylesheet without removing the existing workspace", () => {
  assert.match(html, /js\/admin-core-project-preparation\.js/);
  assert.match(html, /js\/core-disclosure-upload-ui\.js/);
  assert.match(html, /css\/core-disclosure-upload-ui\.css/);
  assert.match(html, /id="sectionsList"/);
  assert.match(css, /\.core-disclosure-upload-panel/);
});

test("new UI does not perform direct browser Storage uploads", () => {
  assert.doesNotMatch(js, /\.storage\.from\(/);
  assert.match(js, /fetch\(API_BASE/);
});
