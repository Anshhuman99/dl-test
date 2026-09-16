import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'DI Test — CBT Platform',
  description: 'Computer-Based Testing Platform Foundation',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased bg-neutral-950 text-neutral-100">{children}</body>
    </html>
  );
}
