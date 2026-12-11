import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { AssistantSidebarProvider } from '@/context/AssistantSidebarContext';
import { AppShell } from '@/components/AppShell';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'Oakridge USD | K-12 Student Records & Early-Warning Analytics',
  description:
    'CS333 Database Systems Project — PostgreSQL 17, Drizzle ORM, OneRoster 1.2 reference schema, scikit-learn early warning, pgvector Hybrid RAG, and read-only NL-to-SQL.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable}`}
    >
      <body className="min-h-screen bg-gray-100 font-sans text-gray-900 antialiased">
        <AssistantSidebarProvider>
          <AppShell>{children}</AppShell>
        </AssistantSidebarProvider>
      </body>
    </html>
  );
}
