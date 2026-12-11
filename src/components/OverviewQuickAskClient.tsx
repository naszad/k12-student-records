'use client';

import { MessagesSquare, Sparkles } from 'lucide-react';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';

interface OpenAssistantButtonProps {
  label?: string;
  prompt?: string;
  autoSend?: boolean;
  newChat?: boolean;
  variant?: 'primary' | 'secondary' | 'subtle';
  icon?: 'sparkles' | 'chat';
  className?: string;
}

export function OpenAssistantButton({
  label = 'Ask AI Assistant',
  prompt,
  autoSend = true,
  newChat = true,
  variant = 'primary',
  icon = 'sparkles',
  className = '',
}: OpenAssistantButtonProps) {
  const { setIsOpen, openWithPrompt } = useAssistantSidebar();

  function handleClick() {
    if (prompt) {
      openWithPrompt(prompt, { autoSend, newChat });
    } else {
      setIsOpen(true);
    }
  }

  const baseStyles =
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1';

  const variantStyles: Record<'primary' | 'secondary' | 'subtle', string> = {
    primary: 'bg-blue-600 px-4 py-2 text-sm text-white shadow-sm hover:bg-blue-700',
    secondary:
      'border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100',
    subtle:
      'border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50',
  };

  const IconComponent = icon === 'chat' ? MessagesSquare : Sparkles;

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`${baseStyles} ${variantStyles[variant]} ${className}`.trim()}
    >
      <IconComponent className={variant === 'secondary' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      <span>{label}</span>
    </button>
  );
}
