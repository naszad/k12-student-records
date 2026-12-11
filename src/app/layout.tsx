import type { Metadata } from 'next';
import { NavBar } from '@/components/NavBar';
import './globals.css';

export const metadata: Metadata = {
  title: 'Oakridge USD | K-12 Student Records & Early-Warning Analytics',
  description:
    'CS333 Database Systems Project — PostgreSQL 17, Drizzle ORM, OneRoster 1.2 reference schema, scikit-learn early warning, and read-only NL-to-SQL.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <NavBar />
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          {children}
        </main>
      </body>
    </html>
  );
}
