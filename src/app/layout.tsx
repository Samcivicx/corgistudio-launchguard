import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CorgiStudio LaunchGuard",
  description: "Illustrative launch-solvency stress testing for Solana creators.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
