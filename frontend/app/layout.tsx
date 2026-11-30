import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { LanguageProvider } from "@/lib/i18n";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "SHIFT — Smart Hub for ISET Facilities & Timetables",
  description: "SHIFT — Smart Hub for ISET Facilities & Timetables",
};

export const viewport: Viewport = {
  themeColor: "#F6F8FA",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      dir="ltr"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full bg-white antialiased`}
    >
      <body className="flex min-h-full flex-col bg-white text-ink">
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
