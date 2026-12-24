import type { Metadata } from "next";
import Link from "next/link";
import credits from "@/components/photo-credits.json";

export const metadata: Metadata = { title: "Photo credits | Twiggy Genie" };

export default function CreditsPage() {
  return (
    <main className="panel sheet">
      <Link href="/" className="brand">Twiggy Genie</Link>
      <h1>Photo credits</h1>
      <p className="muted">These photos show the type of dish, not a restaurant&apos;s own plate. All come from Wikimedia Commons and had their backgrounds removed.</p>
      <ul className="credits">{credits.map((c) => (
        <li key={c.dish}><a href={c.page}>{c.dish}</a><span>{c.author}, {c.licenseUrl ? <a href={c.licenseUrl}>{c.license}</a> : c.license}</span></li>))}
      </ul>
    </main>
  );
}
