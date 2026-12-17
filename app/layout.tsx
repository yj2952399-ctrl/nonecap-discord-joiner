import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NoneCap Discord Joiner",
  description: "hCaptcha を NoneCap で解いてトークンで招待に参加する Web ツール",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body className="min-h-screen bg-neutral-950 text-neutral-200 antialiased">{children}</body>
    </html>
  );
}