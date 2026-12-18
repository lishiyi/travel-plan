import React from 'react';
import { CheckCircle2, AlertCircle, Info } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export const Toast: React.FC = () => {
  const { toast, dismissToast } = useApp();
  if (!toast) return null;

  const Icon =
    toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;

  const handleAction = () => {
    if (!toast.action) return;
    const callback = toast.action.onClick;
    dismissToast();
    callback();
  };

  return (
    <div
      key={toast.id}
      role="status"
      aria-live="polite"
      className="animate-toast-in fixed left-1/2 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-[70] max-w-[92vw] pointer-events-none"
    >
      <div
        className={`${
          toast.action ? 'pointer-events-auto' : 'pointer-events-none'
        } flex items-center gap-2.5 pl-4 ${
          toast.action ? 'pr-2 py-1.5' : 'pr-4 py-2.5'
        } rounded-full shadow-lg text-sm font-medium border ${
          toast.tone === 'error'
            ? 'bg-red-600 text-white border-red-500'
            : 'bg-[#14181F] text-white border-white/10 dark:bg-[#F3F4F6] dark:text-[#14181F] dark:border-black/10'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0" />
        <span className="truncate">{toast.message}</span>
        {toast.action && (
          <button
            type="button"
            onClick={handleAction}
            className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-bold transition-colors ${
              toast.tone === 'error'
                ? 'bg-white/20 active:bg-white/30 text-white'
                : 'bg-white/18 active:bg-white/28 text-white dark:bg-black/12 dark:active:bg-black/20 dark:text-[#14181F]'
            }`}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  );
};
