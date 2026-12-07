import type { Metadata } from "next";
import { DM_Sans } from "next/font/google";
import { hasApiKey } from "@/lib/model";
import "./globals.css";

// DM Sans for body text and headings. next/font downloads the files at build time and serves them from this app
// (self-hosted woff2, no runtime requests to Google). Static weights only: 400, 500, 700 in normal and italic.
const dmSans = DM_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "700"],
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-dm-sans",
});

export const metadata: Metadata = {
  title: "Nordhavn Investor Portal",
  description: "AI-native private markets investor & advisor portal of Nordhavn Private Bank.",
};

export const dynamic = "force-dynamic";

/**
 * Root layout: no chrome. The two shells live in their own layouts:
 *   src/app/(investor)/layout.tsx — investor portal (top header) at /, /portfolio, …
 *   src/app/admin/layout.tsx      — admin portal (sidebar) at /admin/…
 * /login and /invite/<token> render bare.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  const keyMissing = !hasApiKey();
  return (
    <html lang="en" className={dmSans.variable}>
      <body className="min-h-screen">
        {keyMissing && (
          <div className="border-b border-warn/20 bg-warn-soft px-6 py-2 text-sm text-warn">
            No Anthropic API key found. Add it to <code>claude.key</code> or set <code>ANTHROPIC_API_KEY</code>, then restart.
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
