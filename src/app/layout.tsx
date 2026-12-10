import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

export const dynamic = "force-dynamic";

const SITE = process.env.URL ?? "https://aldiademo.netlify.app";
const DESC = "Aumentos por IPC e ICL, cobranzas por WhatsApp y la liquidación de cada propietario en un solo lugar.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: "Aldia",
  description: "El cierre de mes de tu cartera de alquileres, en una tarde.",
  openGraph: {
    type: "website",
    locale: "es_AR",
    siteName: "Aldia",
    url: "/presentacion",
    title: "Aldia · El cierre de mes de tu cartera, en una tarde",
    description: DESC,
    images: [{ url: "/og.jpg", width: 1200, height: 630, alt: "Aldia: el cierre de mes de tu cartera de alquileres" }],
  },
  twitter: { card: "summary_large_image", title: "Aldia · El cierre de mes de tu cartera, en una tarde", description: DESC, images: ["/og.jpg"] },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-AR" className={`${GeistSans.variable} ${GeistMono.variable}`} style={{ ["--font-geist" as string]: "var(--font-geist-sans)" }}>
      <body>{children}</body>
    </html>
  );
}
