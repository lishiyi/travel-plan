import React from 'react';
import { CheckCircle2, AlertCircle, Info } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export const Toast: React.FC = () => {
  const { toast } = useApp();
  if (!toast) return null;

  const Icon =
    toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;

  return (
    <div
      key={toast.id}
      role="status"
      aria-live="polite"
      className="animate-toast-in fixed left-1/2 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-[70] max-w-[90vw] pointer-events-none"
    >
      <div
        className={`flex items-center gap-2 px-4 py-2.5 rounded-full shadow-lg text-sm font-medium border ${
          toast.tone === 'error'
            ? 'bg-red-600 text-white border-red-500'
            : 'bg-[#14181F] text-white border-white/10 dark:bg-[#F3F4F6] dark:text-[#14181F] dark:border-black/10'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0" />
        <span className="truncate">{toast.message}</span>
      </div>
    </div>
  );
};
