"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Icon } from "./icons";

const PAGES = [["/", "home", "Home"], ["/orders", "orders", "Orders"], ["/profile", "person", "Profile"]] as const;

/** The top of every page for a logged-in customer. On phones the menu moves to the bottom of the screen, within reach of a thumb. */
export function AppHeader({ city, onHome, children }: { city: string; onHome?: () => void; children?: ReactNode }) {
  const path = usePathname();
  return (
    <header className="app-header">
      <Link href="/" className="brand" onClick={onHome}>Twiggy Genie</Link>
      <nav className="menu" aria-label="Main">{PAGES.map(([href, icon, label]) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined} onClick={href === "/" ? onHome : undefined}>
          <Icon name={icon} size={22} /><span>{label}</span></Link>))}
      </nav>
      <div className="header-end">
        <Link href="/profile" className="city"><Icon name="pin" />{city}<span className="sr-only">, change your address</span></Link>
        {children}
      </div>
    </header>
  );
}
