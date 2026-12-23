import type { ReactNode } from "react";

export const metadata = { title: "Twiggy Genie", description: "Order food by talking to an AI assistant." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
