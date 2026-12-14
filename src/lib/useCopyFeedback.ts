import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';

export function useCopyFeedback(durationMs = 1500) {
  const { copyText } = useApp();
  const [copiedKeys, setCopiedKeys] = useState<Record<string, boolean>>({});
  const timersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      Object.values(timers).forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const copyWithFeedback = useCallback(
    async (key: string, text: string, label?: string) => {
      const ok = await copyText(text, label);
      if (!ok) return false;

      if (timersRef.current[key]) {
        window.clearTimeout(timersRef.current[key]);
      }
      setCopiedKeys((prev) => ({ ...prev, [key]: true }));
      timersRef.current[key] = window.setTimeout(() => {
        setCopiedKeys((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        delete timersRef.current[key];
      }, durationMs);
      return true;
    },
    [copyText, durationMs]
  );

  const isCopied = useCallback((key: string) => Boolean(copiedKeys[key]), [copiedKeys]);

  return { isCopied, copyWithFeedback };
}
