'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

const STORAGE_KEY = 'k12AssistantSidebarOpen';

export interface AssistantSidebarContextValue {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  toggleOpen: () => void;
  openWithPrompt: (
    prompt: string,
    options?: { autoSend?: boolean; newChat?: boolean }
  ) => void;
  pendingPrompt: {
    id: number;
    text: string;
    autoSend: boolean;
    newChat: boolean;
  } | null;
  clearPendingPrompt: () => void;
}

const defaultContextValue: AssistantSidebarContextValue = {
  isOpen: false,
  setIsOpen: () => {},
  toggleOpen: () => {},
  openWithPrompt: () => {},
  pendingPrompt: null,
  clearPendingPrompt: () => {},
};

const AssistantSidebarContext =
  createContext<AssistantSidebarContextValue>(defaultContextValue);

export function AssistantSidebarProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  // Default false during SSR to prevent hydration mismatch, then hydrate on client
  const [isOpen, setIsOpenState] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<{
    id: number;
    text: string;
    autoSend: boolean;
    newChat: boolean;
  } | null>(null);
  const promptCounterRef = useRef(0);

  const persistOpen = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  const setIsOpen = useCallback(
    (open: boolean) => {
      setIsOpenState(open);
      if (typeof window !== 'undefined') {
        persistOpen(open);
      }
    },
    [persistOpen]
  );

  const toggleOpen = useCallback(() => {
    setIsOpenState((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        persistOpen(next);
      }
      return next;
    });
  }, [persistOpen]);

  const openWithPrompt = useCallback(
    (prompt: string, options?: { autoSend?: boolean; newChat?: boolean }) => {
      setIsOpen(true);
      promptCounterRef.current += 1;
      setPendingPrompt({
        id: promptCounterRef.current,
        text: prompt,
        autoSend: options?.autoSend ?? false,
        newChat: options?.newChat ?? false,
      });
    },
    [setIsOpen]
  );

  const clearPendingPrompt = useCallback(() => {
    setPendingPrompt(null);
  }, []);

  // Hydrate persisted open state (defaulting to open on wide viewports >= 1280px)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored !== null) {
        setIsOpenState(JSON.parse(stored) === true);
      } else if (window.innerWidth >= 1280) {
        setIsOpenState(true);
      }
    } catch {
      if (window.innerWidth >= 1280) {
        setIsOpenState(true);
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue !== null) {
        try {
          setIsOpenState(JSON.parse(event.newValue) === true);
        } catch {
          // Ignore malformed value
        }
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Global Cmd/Ctrl + J keyboard shortcut to toggle the AI Assistant rail
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'j'
      ) {
        event.preventDefault();
        toggleOpen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleOpen]);

  const value = useMemo<AssistantSidebarContextValue>(
    () => ({
      isOpen,
      setIsOpen,
      toggleOpen,
      openWithPrompt,
      pendingPrompt,
      clearPendingPrompt,
    }),
    [
      isOpen,
      setIsOpen,
      toggleOpen,
      openWithPrompt,
      pendingPrompt,
      clearPendingPrompt,
    ]
  );

  return (
    <AssistantSidebarContext.Provider value={value}>
      {children}
    </AssistantSidebarContext.Provider>
  );
}

export function useAssistantSidebar(): AssistantSidebarContextValue {
  return useContext(AssistantSidebarContext);
}
