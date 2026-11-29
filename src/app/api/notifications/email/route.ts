import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/session";
import {
  sendTestVerificationEmail,
  sendFraudIncidentAlertEmail,
  sendDailyAnalysisDigestEmail,
  type EmailNotificationConfig,
} from "@/lib/notifications/email-service";
import {
  getSessionSettingsKey,
  getEmailNotificationSettings,
  saveEmailNotificationSettings,
} from "@/lib/notifications/email-settings-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await readSession();
    const key = getSessionSettingsKey(session);
    const existing = getEmailNotificationSettings(key);

    return NextResponse.json({
      success: true,
      workspaceKey: key,
      settings: existing,
      hasApiKey: Boolean(process.env.RESEND_API_KEY),
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Failed to load settings." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await readSession();
    const key = getSessionSettingsKey(session);
    const body = await request.json();
    const action = body.action || "test";

    if (action === "save-settings") {
      if (!key) {
        return NextResponse.json({ success: false, error: "No active workspace session." }, { status: 401 });
      }
      const newSettings: EmailNotificationConfig = {
        recipientEmail: String(body.recipientEmail || "").trim(),
        fraudAlertsEnabled: Boolean(body.fraudAlertsEnabled),
        dailyAnalysisEnabled: Boolean(body.dailyAnalysisEnabled),
        minSeverity: body.minSeverity || "HIGH",
      };

      saveEmailNotificationSettings(key, newSettings);
      return NextResponse.json({ success: true, workspaceKey: key, settings: newSettings });
    }

    if (action === "test") {
      const email = String(body.recipientEmail || "").trim();
      if (!email || !email.includes("@")) {
        return NextResponse.json({ success: false, error: "Please provide a valid recipient email address." }, { status: 400 });
      }

      const result = await sendTestVerificationEmail(email, session?.projectName || "QueryPilotX User");
      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }

      const current = getEmailNotificationSettings(key);
      saveEmailNotificationSettings(key, {
        ...current,
        recipientEmail: email,
      });

      return NextResponse.json({
        success: true,
        message: `Verification email sent successfully to ${email}!`,
        id: result.id,
      });
    }

    if (action === "fraud-alert") {
      const saved = getEmailNotificationSettings(key);
      const email = String(body.recipientEmail || saved.recipientEmail || "").trim();
      if (!email || !email.includes("@")) {
        return NextResponse.json({ success: false, error: "Recipient email is not configured." }, { status: 400 });
      }

      const incident = body.incident;
      if (!incident) {
        return NextResponse.json({ success: false, error: "Incident payload is required." }, { status: 400 });
      }

      const result = await sendFraudIncidentAlertEmail(email, incident);
      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }

      return NextResponse.json({ success: true, message: `Security incident alert sent to ${email}`, id: result.id });
    }

    if (action === "daily-digest") {
      const saved = getEmailNotificationSettings(key);
      const email = String(body.recipientEmail || saved.recipientEmail || "").trim();
      if (!email || !email.includes("@")) {
        return NextResponse.json({ success: false, error: "Recipient email is not configured." }, { status: 400 });
      }

      const summary = body.summary || {
        projectName: session?.projectName || "Supabase Project",
        date: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        metricsAnalyzed: 14,
        anomaliesFound: 0,
        topFindings: ["All transactions and accounts operating within expected historical baselines."],
      };

      const result = await sendDailyAnalysisDigestEmail(email, summary);
      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }

      return NextResponse.json({ success: true, message: `Daily digest email sent to ${email}`, id: result.id });
    }

    return NextResponse.json({ success: false, error: `Unknown action '${action}'.` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Internal server error." },
      { status: 500 }
    );
  }
}
