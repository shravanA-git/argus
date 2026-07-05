import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Argus — multi-agent RAG with self-evaluation",
  description:
    "Upload a document corpus, ask multi-hop questions with citations, and watch Argus grade its own answers with RAGAS metrics.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav className="topnav">
          <Link href="/" className="brand">
            👁 Argus
          </Link>
          <Link href="/" className="navlink">
            Corpus
          </Link>
          <Link href="/ask" className="navlink">
            Ask
          </Link>
          <Link href="/dashboard" className="navlink">
            Eval Dashboard
          </Link>
        </nav>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
