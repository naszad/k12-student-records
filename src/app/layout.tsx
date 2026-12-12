import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { AssistantSidebarProvider } from '@/context/AssistantSidebarContext';
import { AppShell } from '@/components/AppShell';
import './globals.css';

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
      className={`${GeistSans.variable} ${GeistMono.variable}`}
    >
      <body className="min-h-screen bg-gray-100 font-sans text-gray-900 antialiased">
        <AssistantSidebarProvider>
          <AppShell>{children}</AppShell>
        </AssistantSidebarProvider>
      </body>
    </html>
  );
}
