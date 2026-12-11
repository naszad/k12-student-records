'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  GraduationCap,
  LayoutDashboard,
  MessageSquareText,
} from 'lucide-react';
import { DEMO_AS_OF_DATE } from '@/lib/config';

const NAV_ITEMS = [
  { href: '/', label: 'District Overview', icon: LayoutDashboard },
  { href: '/early-warning', label: 'Early Warning', icon: AlertTriangle },
  { href: '/sections', label: 'Section Equity', icon: BarChart3 },
  { href: '/ask', label: 'Ask in English', icon: MessageSquareText },
  { href: '/rosters', label: 'Teacher Rosters', icon: BookOpen },
];

export function NavBar() {
  const pathname = usePathname();

  return (
    <header className="border-b border-slate-200 bg-white sticky top-0 z-30">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4 py-3">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900">
                Oakridge USD · Student Records
              </div>
              <div className="text-xs text-slate-500">
                OneRoster 1.2 Reference · PostgreSQL 17 + pgvector
              </div>
            </div>
          </Link>

          <nav className="flex flex-wrap items-center gap-1">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active =
                href === '/' ? pathname === '/' : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
              As-Of Date: <strong className="ml-1 font-semibold">{DEMO_AS_OF_DATE}</strong>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
