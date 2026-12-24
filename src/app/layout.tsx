import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = { title: "Twiggy Genie", description: "Order food by talking to an AI assistant." };
export const viewport: Viewport = { themeColor: "#e8e8dc" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
