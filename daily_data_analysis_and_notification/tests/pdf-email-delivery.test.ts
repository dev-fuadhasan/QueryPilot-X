import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  extractTopFindingsFromPayload,
  isValidRecipientEmail,
  sendReportPdfEmail
} from "../pdf/pdf-email-service";
import {
  loadSharedSettingsEnvelope,
  saveSharedSettingsEnvelope
} from "../storage/shared-cloud-storage";
import { getDefaultDailySettings } from "../storage";

const VALID_PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% QueryPilot-X PDF email attachment verification payload with sufficient bytes for validation.\n%%EOF\n",
  "utf8"
);

test("isValidRecipientEmail validates standard emails and rejects invalid inputs", () => {
  assert.equal(isValidRecipientEmail("saikat2day@gmail.com"), true);
  assert.equal(isValidRecipientEmail("  ops.team+alerts@company.co.uk  "), true);
  assert.equal(isValidRecipientEmail(""), false);
  assert.equal(isValidRecipientEmail("not-an-email"), false);
  assert.equal(isValidRecipientEmail("missing-domain@"), false);
  assert.equal(isValidRecipientEmail("has spaces@gmail.com"), false);
});

test("sendReportPdfEmail dispatches PDF attachment via Resend API with escaped HTML and valid base64 PDF", async () => {
  let capturedUrl = "";
  let capturedAuth = "";
  let capturedBody: Record<string, unknown> | null = null;

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedAuth = String((init?.headers as Record<string, string>)?.Authorization || "");
    capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: "re_test_pdf_123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }) as typeof fetch;

  const result = await sendReportPdfEmail({
    toEmail: "saikat2day@gmail.com",
    projectName: "QueryPilot <Practice>",
    domainName: "Sales & E-commerce",
    datasetTable: "data_set_2",
    generationType: "automatic",
    frequency: "weekly",
    periodStart: "2024-01-01",
    periodEnd: "2024-01-01",
    summaryText: "Revenue reached 19,328.01.",
    topFindings: ["Gross Profit loss reduced by 96.8%", "Units Sold <script>alert(1)</script>"],
    pdfFilename: "../unsafe/querypilot-x-sales-2024-01-01.pdf",
    pdfBytes: VALID_PDF_BYTES,
    apiKey: "re_test_api_key",
    fromEmail: "QueryPilotX <alerts@querypilotx.tech>",
    fetchImpl: mockFetch
  });

  assert.equal(result.attempted, true);
  assert.equal(result.sent, true);
  assert.equal(result.recipientEmail, "saikat2day@gmail.com");
  assert.equal(result.id, "re_test_pdf_123");

  assert.equal(capturedUrl, "https://api.resend.com/emails");
  assert.equal(capturedAuth, "Bearer re_test_api_key");
  const sentPayload = capturedBody as Record<string, unknown> | null;
  assert.ok(sentPayload);
  assert.deepEqual(sentPayload.to, ["saikat2day@gmail.com"]);
  assert.equal(sentPayload.from, "QueryPilotX <alerts@querypilotx.tech>");
  assert.match(String(sentPayload.subject), /Sales & E-commerce PDF Report/);
  assert.match(String(sentPayload.html), /QueryPilot &lt;Practice&gt;/);
  assert.doesNotMatch(String(sentPayload.html), /<script>/);

  const attachments = sentPayload.attachments as Array<{ filename: string; content: string; content_type: string }>;
  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].filename, "querypilot-x-sales-2024-01-01.pdf");
  assert.equal(attachments[0].content_type, "application/pdf");
  const decoded = Buffer.from(attachments[0].content, "base64");
  assert.equal(decoded.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.equal(decoded.equals(VALID_PDF_BYTES), true);
});

test("sendReportPdfEmail fails gracefully without throwing when API key is missing or Resend rejects", async () => {
  const prevKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const missingKeyResult = await sendReportPdfEmail({
      toEmail: "saikat2day@gmail.com",
      projectName: "Practice",
      domainName: "Sales & E-commerce",
      datasetTable: "orders",
      generationType: "manual",
      frequency: "manual",
      periodStart: "2024-01-01",
      periodEnd: "2024-01-07",
      pdfFilename: "report.pdf",
      pdfBytes: VALID_PDF_BYTES
    });
    assert.equal(missingKeyResult.attempted, true);
    assert.equal(missingKeyResult.sent, false);
    assert.match(missingKeyResult.error || "", /Resend API key/i);
  } finally {
    if (prevKey !== undefined) process.env.RESEND_API_KEY = prevKey;
  }

  const failingFetch = (async () =>
    new Response(JSON.stringify({ message: "Domain not verified" }), {
      status: 403,
      headers: { "Content-Type": "application/json" }
    })) as typeof fetch;

  const httpFailResult = await sendReportPdfEmail({
    toEmail: "saikat2day@gmail.com",
    projectName: "Practice",
    domainName: "Sales & E-commerce",
    datasetTable: "orders",
    generationType: "manual",
    frequency: "manual",
    periodStart: "2024-01-01",
    periodEnd: "2024-01-07",
    pdfFilename: "report.pdf",
    pdfBytes: VALID_PDF_BYTES,
    apiKey: "re_test_key",
    fetchImpl: failingFetch
  });
  assert.equal(httpFailResult.attempted, true);
  assert.equal(httpFailResult.sent, false);
  assert.match(httpFailResult.error || "", /Domain not verified/);
});

test("Shared settings envelope persists and updates recipientEmail alongside schedule settings", async () => {
  const tempRoot = mkdtempSync(path.join(tmpdir(), "qp-email-settings-"));
  const env = process.env as Record<string, string | undefined>;
  const prevDir = env.QUERYPILOT_REPORT_DIRECTORY;
  const prevUrl = env.QUERYPILOT_STORAGE_SUPABASE_URL;
  const prevCoreUrl = env.QUERYPILOT_CORE_SUPABASE_URL;
  env.QUERYPILOT_REPORT_DIRECTORY = tempRoot;
  delete env.QUERYPILOT_STORAGE_SUPABASE_URL;
  delete env.QUERYPILOT_CORE_SUPABASE_URL;

  try {
    const baseSettings = getDefaultDailySettings("org_mail_test");
    await saveSharedSettingsEnvelope("usr_mail01", baseSettings, undefined, "saikat2day@gmail.com");

    const loaded1 = await loadSharedSettingsEnvelope("usr_mail01");
    assert.equal(loaded1?.recipientEmail, "saikat2day@gmail.com");

    // Updating schedule without passing recipientEmail preserves existing email
    await saveSharedSettingsEnvelope("usr_mail01", { ...baseSettings, frequency: "weekly" });
    const loaded2 = await loadSharedSettingsEnvelope("usr_mail01");
    assert.equal(loaded2?.recipientEmail, "saikat2day@gmail.com");
    assert.equal(loaded2?.settings.frequency, "weekly");

    // Passing empty string clears recipientEmail
    await saveSharedSettingsEnvelope("usr_mail01", baseSettings, undefined, "");
    const loaded3 = await loadSharedSettingsEnvelope("usr_mail01");
    assert.equal(loaded3?.recipientEmail, undefined);
  } finally {
    if (prevDir === undefined) delete env.QUERYPILOT_REPORT_DIRECTORY;
    else env.QUERYPILOT_REPORT_DIRECTORY = prevDir;
    if (prevUrl !== undefined) env.QUERYPILOT_STORAGE_SUPABASE_URL = prevUrl;
    if (prevCoreUrl !== undefined) env.QUERYPILOT_CORE_SUPABASE_URL = prevCoreUrl;
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("extractTopFindingsFromPayload pulls up to 5 titles safely", () => {
  const findings = extractTopFindingsFromPayload({
    tools: {
      intelligenceBrief: {
        findings: [
          { title: "F1" },
          { title: "F2" },
          { title: "" },
          { title: "F3" }
        ]
      }
    }
  });
  assert.deepEqual(findings, ["F1", "F2", "F3"]);
  assert.deepEqual(extractTopFindingsFromPayload(null), []);
});
