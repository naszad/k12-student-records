'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Calendar,
  Database,
  GraduationCap,
  LayoutDashboard,
  MessagesSquare,
} from 'lucide-react';
import { DEMO_AS_OF_DATE } from '@/lib/config';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';
import { StudentAvatar } from '@/components/ui/Primitives';

const PRIMARY_NAV = [
  { href: '/', label: 'District Overview', icon: LayoutDashboard },
  { href: '/early-warning', label: 'Early Warning', icon: AlertTriangle },
  { href: '/sections', label: 'Section Equity', icon: BarChart3 },
  { href: '/rosters', label: 'Teacher Rosters', icon: BookOpen },
];

export function AppSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { isOpen, toggleOpen } = useAssistantSidebar();

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div className="flex h-full w-full flex-col border-r border-gray-200 bg-[#fafafa] text-gray-700">
      {/* Brand + Counselor Identity Header */}
      <div className="space-y-3.5 border-b border-gray-200 px-4 py-4">
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-gray-900">
              Oakridge USD
            </div>
            <div className="truncate text-[11px] font-medium text-gray-500">
              SY2025-2026 · K–12 SIS
            </div>
          </div>
        </Link>

        {/* Counselor Profile Card (EntryPoint UserProfile pattern) */}
        <div className="flex items-center gap-2.5 rounded-lg border border-gray-200/80 bg-white px-2.5 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <StudentAvatar name="Elena Vance" size="sm" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-xs font-semibold text-gray-900">
              Elena Vance
            </div>
            <div className="truncate text-[11px] text-gray-500">
              High School Counselor
            </div>
          </div>
        </div>

        {/* Locked Demo As-Of Date Pill */}
        <div className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-gray-500">
            <Calendar className="h-3.5 w-3.5 text-blue-600" />
            As-Of
          </span>
          <span className="font-mono text-[11px] font-semibold text-gray-900">
            {DEMO_AS_OF_DATE}
          </span>
        </div>
      </div>

      {/* Navigation Sections */}
      <nav
        aria-label="Primary navigation"
        className="k12-scrollbar flex-1 space-y-5 overflow-y-auto px-3 py-4"
      >
        <div>
          <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
            Analytics
          </div>
          <ul className="space-y-1">
            {PRIMARY_NAV.map(({ href, label, icon: Icon }) => {
              const active = isActive(href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
                      active
                        ? 'bg-blue-50 font-medium text-blue-700 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.18)]'
                        : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? 'text-blue-600' : 'text-gray-500'
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="border-t border-gray-200 pt-4">
          <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
            Counselor Tools
          </div>
          <ul className="space-y-1">
            <li>
              <Link
                href="/ask"
                onClick={onNavigate}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
                  isActive('/ask')
                    ? 'bg-blue-50 font-medium text-blue-700 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.18)]'
                    : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <Database
                  className={`h-4 w-4 shrink-0 ${
                    isActive('/ask') ? 'text-blue-600' : 'text-gray-500'
                  }`}
                />
                <span className="truncate">SQL Workbench</span>
              </Link>
            </li>

            <li>
              <button
                type="button"
                id="sidebar-ai-assistant-toggle"
                onClick={() => {
                  toggleOpen();
                  onNavigate?.();
                }}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition-colors ${
                  isOpen
                    ? 'bg-blue-50 font-medium text-blue-700 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.18)]'
                    : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <MessagesSquare className="h-4 w-4 shrink-0 text-blue-600" />
                  <span className="truncate">AI Assistant</span>
                </span>
                {isOpen ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                    Open
                  </span>
                ) : (
                  <kbd className="rounded border border-gray-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-gray-500">
                    ⌘J
                  </kbd>
                )}
              </button>
            </li>
          </ul>
        </div>
      </nav>

      {/* Footer System Status Pill */}
      <div className="border-t border-gray-200 p-3.5">
        <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-800">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            PostgreSQL 17 · pgvector
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-gray-500">
            Read-only guard: nlq_reader
          </div>
        </div>
      </div>
    </div>
  );
}
