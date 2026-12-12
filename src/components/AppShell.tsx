'use client';

import type React from 'react';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { GraduationCap, Menu, MessagesSquare, X } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { AssistantSidebar } from '@/components/AssistantSidebar';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { isOpen, toggleOpen } = useAssistantSidebar();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  return (
    <div className="min-h-screen bg-gray-100 text-gray-900">
      {/* Desktop Fixed Left Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[240px] lg:block">
        <AppSidebar />
      </aside>

      {/* Mobile Compact Header Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
          >
            <Menu className="h-4 w-4" />
          </button>
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600 text-white">
              <GraduationCap className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight text-gray-900">
              Oakridge USD
            </span>
          </Link>
        </div>
        <button
          type="button"
          onClick={toggleOpen}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
        >
          <MessagesSquare className="h-3.5 w-3.5 text-blue-600" />
          AI Assistant
        </button>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Dismiss navigation"
            className="fixed inset-0 bg-gray-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 flex h-full w-[260px] max-w-[85vw] flex-col bg-[#fafafa] shadow-xl">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-3.5 right-3 z-20 inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 hover:text-gray-900"
            >
              <X className="h-4 w-4" />
            </button>
            <AppSidebar onNavigate={() => setMobileNavOpen(false)} />
          </div>
        </div>
      )}

      {/* Main Content Push Wrapper (EntryPoint 3-column push layout) */}
      <div
        className={`min-h-screen bg-gray-100 transition-[padding] duration-300 ease-in-out lg:pl-[240px] ${
          isOpen ? 'xl:pr-[420px]' : 'pr-0'
        }`}
      >
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
          {children}
        </main>
      </div>

      {/* EntryPoint-Style Floating Top-Right Trigger when Assistant Rail is Collapsed */}
      {!isOpen && (
        <button
          id="assistant-sidebar-trigger"
          type="button"
          onClick={toggleOpen}
          aria-label="Open AI Assistant"
          className="fixed bottom-6 right-6 z-40 hidden items-center gap-2 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-medium text-gray-700 shadow-md transition-all hover:border-blue-300 hover:bg-gray-50 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40 lg:inline-flex"
        >
          <MessagesSquare className="h-4 w-4 text-blue-600" />
          <span>AI Assistant</span>
          <kbd className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-gray-500">
            ⌘J
          </kbd>
        </button>
      )}

      {/* Persistent Right Collapsible RAG AI Assistant Rail */}
      <Suspense fallback={null}>
        <AssistantSidebar />
      </Suspense>
    </div>
  );
}
