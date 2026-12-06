import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./landing.css";
import "./ask-ai.css";
import "./visual-panel.css";
import "./redesign.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "QueryPilot — Intelligent Data Workspace",
  description: "A unified workspace for connected data analysis, daily intelligence, and real-time fraud monitoring.",
  icons: {
    icon: [{ url: "/querypilot-logo.svg", type: "image/svg+xml" }],
    shortcut: "/querypilot-logo.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0F172A",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
