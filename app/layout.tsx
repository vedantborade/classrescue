import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'ClassRescue — Today’s timetable, repaired with proof.',
  description:
    'Rapid, clash-free college timetable repair with constraint proofs, independent verification, and instant student notices.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-[#FAFAF9] font-sans text-[#0F172A] antialiased">
        {children}
      </body>
    </html>
  );
}
