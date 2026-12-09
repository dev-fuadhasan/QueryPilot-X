"use client";

import React, { useState } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Info,
  X,
  Copy,
  Check,
  Terminal,
  Activity,
  ArrowRight,
  Database,
  Calendar,
  UserCheck,
  Mail,
  Send,
  RotateCcw,
  Share2,
  Layers
} from "lucide-react";
import type { ChangeNotification } from "../types";
import { generateSafeSqlRollback, estimateBlastRadius } from "../risk-engine";

interface IncidentForensicModalProps {
  incident: ChangeNotification | null;
  onClose: () => void;
}

export default function IncidentForensicModal({ incident, onClose }: IncidentForensicModalProps) {
  const [copied, setCopied] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);

  if (!incident) return null;

  const assessment = incident.riskAssessment || {
    score: incident.riskScore || 15,
    severity: incident.riskSeverity || "LOW",
    factors: [],
    recommendation: "Routine database modification. Standard operational monitoring applies."
  };

  const rollbackPlan = generateSafeSqlRollback(
    incident.tableName,
    incident.recordId,
    incident.columnName,
    incident.oldValue,
    incident.newValue,
    incident.changeType || "UPDATE"
  );

  const blastRadius = estimateBlastRadius(incident.tableName, incident.columnName);

  const copyJson = () => {
    navigator.clipboard.writeText(JSON.stringify(incident, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(rollbackPlan.sql);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2500);
  };

  const handleEmailIncident = async () => {
    setEmailing(true);
    setEmailSuccess(null);
    try {
      const res = await fetch("/api/notifications/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "fraud-alert", incident }),
      });
      const data = await res.json();
      if (data.success) {
        setEmailSuccess("Alert Dispatched via Email!");
        setTimeout(() => setEmailSuccess(null), 4000);
      } else {
        alert(data.error || "Failed to dispatch email. Please configure recipient email in Profile.");
      }
    } catch {
      alert("Network error sending incident email.");
    } finally {
      setEmailing(false);
    }
  };

  const severityColors = {
    CRITICAL: { bg: "#fef2f2", text: "#b91c1c", border: "#fecaca", badge: "#dc2626", icon: ShieldAlert },
    HIGH: { bg: "#fff7ed", text: "#c2410c", border: "#fed7aa", badge: "#ea580c", icon: AlertTriangle },
    MEDIUM: { bg: "#fefce8", text: "#a16207", border: "#fef08a", badge: "#ca8a04", icon: Activity },
    LOW: { bg: "#f0fdf4", text: "#15803d", border: "#bbf7d0", badge: "#16a34a", icon: ShieldCheck }
  };

  const theme = severityColors[assessment.severity] || severityColors.LOW;
  const SeverityIcon = theme.icon;

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(15, 23, 42, 0.65)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: "20px"
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "#141c2a",
          borderRadius: "14px",
          width: "100%",
          maxWidth: "680px",
          maxHeight: "90vh",
          overflowY: "auto",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
          border: "1px solid #293447",
          display: "flex",
          flexDirection: "column"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* MODAL HEADER */}
        <div
          style={{
            padding: "18px 24px",
            borderBottom: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#141c2a"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: theme.bg,
                color: theme.badge,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                border: `1px solid ${theme.border}`
              }}
            >
              <SeverityIcon size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#e8edf7" }}>
                Incident Forensic Investigation
              </h3>
              <p style={{ margin: 0, fontSize: "12px", color: "#a5b1c4" }}>
                Deep-dive anomaly risk evaluation and root cause telemetry
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "transparent",
              border: 0,
              color: "#a5b1c4",
              cursor: "pointer",
              padding: "4px",
              borderRadius: "6px"
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* MODAL BODY */}
        <div style={{ padding: "24px", display: "flex", flexDirection: "column", gap: "20px" }}>
          
          {/* RISK SCORE CARD */}
          <div
            style={{
              background: theme.bg,
              border: `1px solid ${theme.border}`,
              borderRadius: "12px",
              padding: "18px 20px"
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "12px", fontWeight: 700, color: theme.text, textTransform: "uppercase" }}>
                  Risk Classification
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    padding: "3px 8px",
                    borderRadius: "6px",
                    background: theme.badge,
                    color: "#ffffff"
                  }}
                >
                  {assessment.severity}
                </span>
              </div>
              <div style={{ fontSize: "20px", fontWeight: 800, color: theme.badge }}>
                {assessment.score} <span style={{ fontSize: "12px", color: theme.text }}>/ 100</span>
              </div>
            </div>

            {/* Score Bar */}
            <div
              style={{
                width: "100%",
                height: "8px",
                borderRadius: "4px",
                background: "#192333",
                overflow: "hidden"
              }}
            >
              <div
                style={{
                  width: `${assessment.score}%`,
                  height: "100%",
                  background: theme.badge,
                  borderRadius: "4px",
                  transition: "width 0.4s ease"
                }}
              />
            </div>

            {/* Recommendation */}
            <div style={{ marginTop: "14px", display: "flex", gap: "8px", alignItems: "flex-start" }}>
              <Info size={16} style={{ color: theme.badge, flexShrink: 0, marginTop: "2px" }} />
              <p style={{ margin: 0, fontSize: "12px", color: theme.text, lineHeight: 1.5, fontWeight: 500 }}>
                {assessment.recommendation}
              </p>
            </div>
          </div>

          {/* TRIGGERED RISK FACTORS */}
          <div>
            <h4 style={{ margin: "0 0 10px", fontSize: "13px", fontWeight: 700, color: "#e8edf7", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Triggered Risk Factors ({assessment.factors.length})
            </h4>
            {assessment.factors.length === 0 ? (
              <p style={{ fontSize: "12px", color: "#a5b1c4", margin: 0, padding: "10px 14px", background: "#141c2a", borderRadius: "8px" }}>
                No anomalous or hazardous conditions detected for this change.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {assessment.factors.map((f, idx) => (
                  <div
                    key={idx}
                    style={{
                      background: "#141c2a",
                      border: "1px solid #293447",
                      borderRadius: "8px",
                      padding: "10px 14px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "12px"
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: "12px", color: "#e8edf7", display: "block" }}>
                        {f.factor}
                      </strong>
                      <span style={{ fontSize: "11px", color: "#a5b1c4" }}>
                        {f.description}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 700,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: "#202d4c",
                        color: "#fda4af",
                        whiteSpace: "nowrap"
                      }}
                    >
                      +{f.weight} pts
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RECORD DIFF PREVIEW */}
          <div>
            <h4 style={{ margin: "0 0 10px", fontSize: "13px", fontWeight: 700, color: "#e8edf7", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Modified Payload
            </h4>
            <div
              style={{
                background: "#141c2a",
                border: "1px solid #293447",
                borderRadius: "10px",
                padding: "14px 18px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "16px",
                flexWrap: "wrap"
              }}
            >
              <div>
                <span style={{ fontSize: "10px", color: "#a5b1c4", fontWeight: 700, textTransform: "uppercase" }}>Target Column</span>
                <div style={{ fontSize: "13px", fontWeight: 700, color: "#e8edf7" }}>{incident.columnName}</div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <div>
                  <span style={{ fontSize: "10px", color: "#a5b1c4", fontWeight: 700 }}>OLD</span>
                  <div style={{ fontFamily: "monospace", fontSize: "12px", color: "#fda4af", textDecoration: "line-through" }}>
                    {String(incident.oldValue)}
                  </div>
                </div>
                <ArrowRight size={14} style={{ color: "#a5b1c4" }} />
                <div>
                  <span style={{ fontSize: "10px", color: "#a5b1c4", fontWeight: 700 }}>NEW</span>
                  <div style={{ fontFamily: "monospace", fontSize: "12px", color: "#5ee0ad", fontWeight: 700 }}>
                    {String(incident.newValue)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* METADATA SPECIFICATIONS */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: "10px",
              background: "#192333",
              padding: "12px 16px",
              borderRadius: "8px",
              fontSize: "11px",
              color: "#e8edf7"
            }}
          >
            <div>
              <strong>Table:</strong> {incident.tableName}
            </div>
            <div>
              <strong>Record ID:</strong> #{incident.recordId}
            </div>
            <div>
              <strong>Actor / Source:</strong> {incident.changedBy || "Database Editor"}
            </div>
            <div>
              <strong>Timestamp:</strong> {incident.timestamp}
            </div>
          </div>

          {/* RELATIONAL BLAST RADIUS MATRIX */}
          <div
            style={{
              background: "#141c2a",
              border: "1px solid #293447",
              borderRadius: "10px",
              padding: "16px 20px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <Share2 size={15} color="#2563eb" />
                <h4 style={{ margin: 0, fontSize: "12px", fontWeight: 700, color: "#e8edf7", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                  Relational Blast Radius & Cascading Impact
                </h4>
              </div>
              <span
                style={{
                  fontSize: "10px",
                  fontWeight: 800,
                  padding: "3px 8px",
                  borderRadius: "6px",
                  background: blastRadius.impactScope === "SYSTEM_WIDE" ? "#192333" : blastRadius.impactScope === "CROSS_TABLE" ? "#192333" : "#192333",
                  color: blastRadius.impactScope === "SYSTEM_WIDE" ? "#fda4af" : blastRadius.impactScope === "CROSS_TABLE" ? "#fda4af" : "#5ee0ad",
                  border: `1px solid ${blastRadius.impactScope === "SYSTEM_WIDE" ? "#673847" : blastRadius.impactScope === "CROSS_TABLE" ? "#673847" : "#28564a"}`,
                }}
              >
                {blastRadius.impactScope === "SYSTEM_WIDE" ? "🌐 SYSTEM-WIDE IMPACT" : blastRadius.impactScope === "CROSS_TABLE" ? "⚡ CROSS-TABLE CASCADE" : "🔒 LOCAL RECORD ISOLATION"}
              </span>
            </div>

            <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#e8edf7", lineHeight: 1.5 }}>
              {blastRadius.isolationAdvice}
            </p>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "#a5b1c4" }}>
                Dependent Entities ({blastRadius.estimatedDownstreamCount}):
              </span>
              {blastRadius.cascadingEntities.map((ent, idx) => (
                <span
                  key={idx}
                  style={{
                    fontSize: "11px",
                    fontFamily: "monospace",
                    background: "#192333",
                    color: "#e8edf7",
                    padding: "2px 8px",
                    borderRadius: "4px",
                    border: "1px solid #293447",
                  }}
                >
                  {ent}
                </span>
              ))}
            </div>
          </div>

          {/* 1-CLICK SAFE SQL ROLLBACK PLAYBOOK */}
          <div
            style={{
              background: "#0f172a",
              color: "#f8fafc",
              borderRadius: "10px",
              padding: "16px 20px",
              boxShadow: "0 4px 6px -1px rgba(0,0,0,0.1)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <RotateCcw size={15} color="#38bdf8" />
                <strong style={{ fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.05em", color: "#a6b8ff" }}>
                  1-Click Safe SQL Rollback Playbook
                </strong>
              </div>
              <button
                type="button"
                onClick={handleCopySql}
                style={{
                  background: copiedSql ? "#16a34a" : "#1e293b",
                  border: "1px solid #334155",
                  borderRadius: "6px",
                  padding: "4px 10px",
                  fontSize: "11px",
                  fontWeight: 600,
                  color: "#ffffff",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                {copiedSql ? <Check size={12} /> : <Copy size={12} />}
                {copiedSql ? "Rollback SQL Copied!" : "Copy Rollback SQL"}
              </button>
            </div>

            <pre
              style={{
                background: "#020617",
                padding: "10px 14px",
                borderRadius: "6px",
                fontFamily: "ui-monospace, monospace",
                fontSize: "12px",
                color: "#7dd3fc",
                margin: "0 0 8px",
                overflowX: "auto",
                whiteSpace: "pre-wrap",
                border: "1px solid #1e293b",
              }}
            >
              {rollbackPlan.sql}
            </pre>
            <span style={{ fontSize: "11px", color: "#a5b1c4" }}>
              {rollbackPlan.summary}
            </span>
          </div>
        </div>

        {/* MODAL FOOTER */}
        <div
          style={{
            padding: "14px 24px",
            borderTop: "1px solid #e2e8f0",
            background: "#141c2a",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            flexWrap: "wrap"
          }}
        >
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <button
              onClick={copyJson}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                background: "#141c2a",
                border: "1px solid #293447",
                borderRadius: "8px",
                padding: "8px 14px",
                fontSize: "12px",
                fontWeight: 600,
                color: "#e8edf7",
                cursor: "pointer"
              }}
            >
              {copied ? <Check size={14} color="#16a34a" /> : <Copy size={14} />}
              {copied ? "Incident JSON Copied!" : "Export Incident JSON"}
            </button>

            <button
              onClick={handleEmailIncident}
              disabled={emailing}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                background: emailSuccess ? "#192333" : "#192333",
                border: `1px solid ${emailSuccess ? "#28564a" : "#293447"}`,
                borderRadius: "8px",
                padding: "8px 14px",
                fontSize: "12px",
                fontWeight: 600,
                color: emailSuccess ? "#5ee0ad" : "#a6b8ff",
                cursor: "pointer"
              }}
              title="Send instant security alert email to client email via Resend"
            >
              {emailSuccess ? <Check size={14} color="#16a34a" /> : <Mail size={14} />}
              {emailing ? "Dispatching..." : emailSuccess ? emailSuccess : "Email Incident Alert"}
            </button>
          </div>

          <button
            onClick={onClose}
            style={{
              background: "#0f172a",
              color: "#ffffff",
              border: 0,
              borderRadius: "8px",
              padding: "8px 18px",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer"
            }}
          >
            Close Investigation
          </button>
        </div>
      </div>
    </div>
  );
}
