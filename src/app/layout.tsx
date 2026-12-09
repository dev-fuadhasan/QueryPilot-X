import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./landing.css";
import "./ask-ai.css";
import "./visual-panel.css";
import "./redesign.css";
import "./midnight.css";
import "./public-landing.css";
import "./ui-v2.css";
import "./ui-v3.css";

const plusJakarta = Plus_Jakarta_Sans({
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
  title: "QueryPilot — Enterprise BI & Fraud Intelligence",
  description: "Enterprise workspace for AI-powered business intelligence, automated reporting, and real-time fraud defense.",
  icons: {
    icon: [{ url: "/querypilot-logo.svg", type: "image/svg+xml" }],
    shortcut: "/querypilot-logo.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0d1421",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
