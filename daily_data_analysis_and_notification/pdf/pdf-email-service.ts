import { assertValidPdfBuffer } from "../storage/pdf-storage";

export type PdfEmailDeliveryResult = {
  attempted: boolean;
  sent: boolean;
  recipientEmail: string | null;
  id?: string;
  error?: string;
};

export type ReportPdfEmailInput = {
  toEmail: string;
  projectName: string;
  domainName: string;
  datasetTable: string;
  generationType: "automatic" | "manual";
  frequency: string;
  periodStart: string;
  periodEnd: string;
  summaryText?: string | null;
  topFindings?: string[];
  pdfFilename: string;
  pdfBytes: Buffer;
  apiKey?: string;
  fromEmail?: string;
  fetchImpl?: typeof fetch;
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeRecipientEmail(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function isValidRecipientEmail(value: unknown): boolean {
  const email = normalizeRecipientEmail(value);
  return email.length > 0 && email.length <= 254 && EMAIL_REGEX.test(email);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizePdfFilename(filename: string): string {
  const cleaned = filename
    .replace(/^.*[\\/]/, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 140);
  if (!cleaned) return "querypilot-report.pdf";
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}

function formatPdfSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Extracts up to 5 concise finding titles/summaries from a UnifiedDailyAnalysisResult payload
 * for inclusion in the report delivery email body.
 */
export function extractTopFindingsFromPayload(payload: Record<string, unknown> | null | undefined): string[] {
  if (!payload || typeof payload !== "object") return [];
  const tools = payload.tools as Record<string, unknown> | undefined;
  const brief = tools?.intelligenceBrief as { findings?: Array<{ title?: string; summary?: string }> } | undefined;
  if (!Array.isArray(brief?.findings)) return [];
  return brief.findings
    .slice(0, 5)
    .map(item => (typeof item?.title === "string" && item.title.trim() ? item.title.trim() : ""))
    .filter(Boolean);
}

/**
 * Sends a generated PDF report as an email attachment using the workspace's Resend API setup
 * (`RESEND_API_KEY` + `RESEND_FROM_EMAIL`, matching `src/lib/notifications/email-service.ts`).
 * Never throws so PDF generation and archiving always remain resilient.
 */
export async function sendReportPdfEmail(input: ReportPdfEmailInput): Promise<PdfEmailDeliveryResult> {
  const toEmail = normalizeRecipientEmail(input.toEmail);
  if (!isValidRecipientEmail(toEmail)) {
    return {
      attempted: false,
      sent: false,
      recipientEmail: null,
      error: "Invalid recipient email address."
    };
  }

  const key = (input.apiKey || process.env.RESEND_API_KEY || "").trim();
  const from = (
    input.fromEmail
    || process.env.RESEND_FROM_EMAIL
    || "QueryPilotX <alerts@querypilotx.tech>"
  ).trim();

  if (!key) {
    return {
      attempted: true,
      sent: false,
      recipientEmail: toEmail,
      error: "Resend API key is not configured."
    };
  }

  try {
    assertValidPdfBuffer(input.pdfBytes);
  } catch (err) {
    return {
      attempted: true,
      sent: false,
      recipientEmail: toEmail,
      error: err instanceof Error ? err.message : "Invalid PDF attachment."
    };
  }

  const periodLabel = input.periodStart === input.periodEnd
    ? input.periodStart
    : `${input.periodStart} to ${input.periodEnd}`;
  const modeLabel = input.generationType === "automatic" ? "Automatic Scheduled" : "Manual On-Demand";
  const safeFilename = sanitizePdfFilename(input.pdfFilename);
  const sizeLabel = formatPdfSize(input.pdfBytes.byteLength);
  const findings = (input.topFindings || []).filter(Boolean).slice(0, 5);

  const subject = `[QueryPilot-X] ${input.domainName} PDF Report — ${periodLabel} (${modeLabel})`;

  const findingsHtml = findings.length > 0
    ? `
      <div style="margin: 18px 0;">
        <h3 style="margin: 0 0 8px; font-size: 13px; color: #0f172a;">Key Findings</h3>
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 12px 16px; font-size: 12.5px; line-height: 1.6; color: #166534;">
          <ul style="margin: 0; padding-left: 18px;">
            ${findings.map(item => `<li>${escapeHtml(item)}</li>`).join("")}
          </ul>
        </div>
      </div>
    `
    : "";

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #f8fafc; color: #1e293b; margin: 0; padding: 24px;">
        <div style="max-width: 620px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
          <div style="background: #162638; color: #ffffff; padding: 22px 24px;">
            <div style="font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #9cc9b5; font-weight: 700;">QueryPilot-X · Smart Data Understanding</div>
            <h1 style="margin: 6px 0 0; font-size: 20px; font-weight: 700;">${escapeHtml(input.domainName)} Report</h1>
            <p style="margin: 4px 0 0; font-size: 12.5px; color: #cbd5e1;">${escapeHtml(modeLabel)} · ${escapeHtml(periodLabel)}</p>
          </div>
          <div style="padding: 24px;">
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; font-size: 12.5px; line-height: 1.7;">
              <div><strong>Workspace:</strong> ${escapeHtml(input.projectName)}</div>
              <div><strong>Dataset:</strong> ${escapeHtml(input.datasetTable)}</div>
              <div><strong>Report Type:</strong> ${escapeHtml(modeLabel)} (${escapeHtml(input.frequency)})</div>
              <div><strong>Reporting Period:</strong> ${escapeHtml(periodLabel)}</div>
              <div><strong>Attached PDF:</strong> ${escapeHtml(safeFilename)} (${escapeHtml(sizeLabel)})</div>
            </div>
            ${input.summaryText ? `<p style="margin: 18px 0 0; font-size: 13px; line-height: 1.6; color: #334155;"><strong>Executive Summary:</strong> ${escapeHtml(input.summaryText)}</p>` : ""}
            ${findingsHtml}
            <p style="margin: 18px 0 0; font-size: 12px; color: #64748b;">
              Your complete PDF report is attached directly to this email.
            </p>
          </div>
          <div style="background: #f1f5f9; border-top: 1px solid #e2e8f0; padding: 14px 20px; text-align: center; font-size: 11px; color: #64748b;">
            QueryPilot-X · Automated Report Delivery
          </div>
        </div>
      </body>
    </html>
  `;

  const doFetch = input.fetchImpl || fetch;
  try {
    const res = await doFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject,
        html,
        attachments: [
          {
            filename: safeFilename,
            content: input.pdfBytes.toString("base64"),
            content_type: "application/pdf"
          }
        ]
      })
    });

    const data = await res.json().catch(() => ({})) as { id?: string; message?: string; error?: string };
    if (!res.ok) {
      return {
        attempted: true,
        sent: false,
        recipientEmail: toEmail,
        error: data?.message || data?.error || `Resend API returned HTTP ${res.status}`
      };
    }

    return {
      attempted: true,
      sent: true,
      recipientEmail: toEmail,
      id: data.id
    };
  } catch (err) {
    return {
      attempted: true,
      sent: false,
      recipientEmail: toEmail,
      error: err instanceof Error ? err.message : "Network error contacting Resend API."
    };
  }
}
