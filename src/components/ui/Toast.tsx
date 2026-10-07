'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, AlertTriangle, AlertCircle, Info, Clock, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info' | 'rate-limit';

export interface ToastItem {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
  duration?: number; // ms
  retryAfterSeconds?: number;
  remainingSeconds?: number;
}

interface ToastContextType {
  toasts: ToastItem[];
  addToast: (toast: Omit<ToastItem, 'id'>) => string;
  removeToast: (id: string) => void;
  showRateLimitToast: (seconds: number, customMessage?: string) => string;
}

const ToastContext = createContext<ToastContextType | null>(null);

// Event emitter pattern for triggering toasts outside React tree (e.g. from apiClient)
type ToastListener = (toast: Omit<ToastItem, 'id'>) => void;
const listeners = new Set<ToastListener>();

export const toast = {
  success: (message: string, title?: string) => {
    listeners.forEach((fn) => fn({ type: 'success', message, title, duration: 4500 }));
  },
  error: (errorOrMessage: unknown, title?: string) => {
    const cleanMessage = formatUserErrorMessage(errorOrMessage);
    listeners.forEach((fn) => fn({ type: 'error', message: cleanMessage, title, duration: 6000 }));
  },
  warning: (message: string, title?: string) => {
    listeners.forEach((fn) => fn({ type: 'warning', message, title, duration: 5000 }));
  },
  info: (message: string, title?: string) => {
    listeners.forEach((fn) => fn({ type: 'info', message, title, duration: 4000 }));
  },
  rateLimit: (seconds: number, customMessage?: string) => {
    const safeSeconds = Math.max(1, Math.round(seconds || 30));
    listeners.forEach((fn) =>
      fn({
        type: 'rate-limit',
        title: 'Limite de Requisições Atingido',
        message: customMessage || `Muitas tentativas. Aguarde ${safeSeconds} segundos para continuar.`,
        retryAfterSeconds: safeSeconds,
        remainingSeconds: safeSeconds,
        duration: safeSeconds * 1000 + 4000,
      })
    );
  },
};

/**
 * FRONT-03 / SEC-02: Formats and sanitizes error messages for end-users.
 * Strictly prevents leaking stack traces, Prisma queries, SQL exceptions,
 * internal filesystem paths, or sensitive system details.
 */
export function formatUserErrorMessage(err: unknown): string {
  if (!err) return 'Ocorreu um erro inesperado. Tente novamente em instantes.';

  let raw = '';
  if (typeof err === 'string') {
    raw = err;
  } else if (err instanceof Error) {
    raw = err.message;
  } else if (typeof err === 'object' && err !== null) {
    const obj = err as Record<string, any>;
    raw = obj.error || obj.message || JSON.stringify(err);
  }

  // Detect and neutralize stack traces or code pointers
  if (
    /at\s+[\w.<>$]+(?:\s+\(.*?\))?/i.test(raw) ||
    /node_modules/i.test(raw) ||
    /webpack-internal/i.test(raw) ||
    /^[A-Za-z]+Error:/i.test(raw)
  ) {
    raw = raw.split(/\r?\n/)[0].replace(/^[A-Za-z]+Error:\s*/, '');
  }

  // Filter sensitive database and Prisma internals
  if (
    /prisma|postgresql|database|pg_|sqlite|mysql|syntax error|relation.*does not exist|foreign key constraint|p20\d\d/i.test(
      raw
    )
  ) {
    return 'Ocorreu uma instabilidade na consulta de dados. Nossa equipe já foi notificada. Tente novamente em instantes.';
  }

  // Filter internal server paths (Windows C:\ or Unix /home/...)
  if (/[a-zA-Z]:\\[^\s]+|\/(?:home|usr|var|app)\/[^\s]+/i.test(raw)) {
    return 'Ocorreu um erro interno no servidor ao processar o recurso.';
  }

  // Filter network connection failure leaks
  if (/fetch failed|econnrefused|econnreset|etimedout|networkerror/i.test(raw)) {
    return 'Não foi possível conectar ao servidor. Verifique sua conexão com a internet.';
  }

  // Filter HTTP 503 Service Unavailable
  if (/503|service unavailable|temporariamente indisponível/i.test(raw)) {
    return 'Serviço temporariamente indisponível para manutenção. Tente novamente em instantes.';
  }

  // Filter HTTP 429 Too Many Requests
  if (/429|too many requests|rate limit/i.test(raw)) {
    return 'Muitas tentativas em pouco tempo. Por favor, aguarde alguns instantes.';
  }

  // Generic fallback if empty or too long (> 200 chars often indicates leaked stack or json)
  if (!raw.trim()) {
    return 'Ocorreu um erro ao processar sua solicitação.';
  }
  if (raw.length > 250) {
    return raw.slice(0, 240) + '…';
  }

  return raw;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((toastData: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newToast: ToastItem = {
      ...toastData,
      id,
      remainingSeconds: toastData.retryAfterSeconds ?? (toastData.type === 'rate-limit' ? 30 : undefined),
    };

    setToasts((prev) => [...prev.slice(-4), newToast]); // Limit to max 5 visible toasts

    if (newToast.type !== 'rate-limit' && newToast.duration) {
      setTimeout(() => {
        removeToast(id);
      }, newToast.duration);
    }

    return id;
  }, [removeToast]);

  const showRateLimitToast = useCallback(
    (seconds: number, customMessage?: string) => {
      const safeSeconds = Math.max(1, Math.round(seconds || 30));
      return addToast({
        type: 'rate-limit',
        title: 'Limite de Requisições Atingido',
        message: customMessage || `Muitas tentativas. Aguarde ${safeSeconds} segundos para continuar.`,
        retryAfterSeconds: safeSeconds,
        remainingSeconds: safeSeconds,
      });
    },
    [addToast]
  );

  // Subscribe external listeners (apiClient, outside React components)
  useEffect(() => {
    const listener: ToastListener = (data) => {
      addToast(data);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [addToast]);

  // Rate-limit countdown ticker effect
  useEffect(() => {
    const interval = setInterval(() => {
      setToasts((prevToasts) => {
        const hasRateLimit = prevToasts.some((t) => t.type === 'rate-limit');
        if (!hasRateLimit) return prevToasts;

        return prevToasts
          .map((t) => {
            if (t.type === 'rate-limit' && t.remainingSeconds !== undefined) {
              const nextSec = t.remainingSeconds - 1;
              if (nextSec <= 0) {
                return {
                  ...t,
                  remainingSeconds: 0,
                  message: 'Pronto! Você já pode tentar novamente.',
                };
              }
              return {
                ...t,
                remainingSeconds: nextSec,
                message: `Muitas tentativas. Aguarde ${nextSec} segundos para continuar.`,
              };
            }
            return t;
          })
          .filter((t) => !(t.type === 'rate-limit' && t.remainingSeconds === 0 && (t as any).dismissed));
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast, showRateLimitToast }}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      toasts: [],
      addToast: () => '',
      removeToast: () => {},
      showRateLimitToast: () => '',
      toast,
    };
  }
  return { ...ctx, toast };
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-3 sm:px-0"
    >
      <AnimatePresence>
        {toasts.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={() => onDismiss(item.id)} />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const isRateLimit = item.type === 'rate-limit';
  const isZero = isRateLimit && item.remainingSeconds === 0;

  const typeConfig = {
    success: {
      icon: CheckCircle2,
      border: 'border-emerald-500/40 dark:border-emerald-500/30',
      bg: 'bg-emerald-50/95 dark:bg-[#071F14]/95 text-emerald-950 dark:text-emerald-100',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
    },
    error: {
      icon: AlertCircle,
      border: 'border-rose-500/40 dark:border-rose-500/30',
      bg: 'bg-rose-50/95 dark:bg-[#200A0E]/95 text-rose-950 dark:text-rose-100',
      iconColor: 'text-rose-600 dark:text-rose-400',
    },
    warning: {
      icon: AlertTriangle,
      border: 'border-amber-500/40 dark:border-amber-500/30',
      bg: 'bg-amber-50/95 dark:bg-[#201505]/95 text-amber-950 dark:text-amber-100',
      iconColor: 'text-amber-600 dark:text-amber-400',
    },
    info: {
      icon: Info,
      border: 'border-sky-500/40 dark:border-sky-500/30',
      bg: 'bg-sky-50/95 dark:bg-[#0A1628]/95 text-sky-950 dark:text-sky-100',
      iconColor: 'text-sky-600 dark:text-sky-400',
    },
    'rate-limit': {
      icon: Clock,
      border: isZero
        ? 'border-emerald-500/50 dark:border-emerald-500/40'
        : 'border-amber-500/50 dark:border-amber-500/40',
      bg: isZero
        ? 'bg-emerald-50/95 dark:bg-[#071F14]/95 text-emerald-950 dark:text-emerald-100'
        : 'bg-amber-50/95 dark:bg-[#241706]/95 text-amber-950 dark:text-amber-100',
      iconColor: isZero ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400',
    },
  }[item.type];

  const Icon = typeConfig.icon;
  const initialSec = item.retryAfterSeconds || 30;
  const remainingSec = item.remainingSeconds ?? 0;
  const progressPercent = Math.max(0, Math.min(100, (remainingSec / initialSec) * 100));

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.95 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      role={item.type === 'error' || item.type === 'rate-limit' ? 'alert' : 'status'}
      className={`pointer-events-auto relative overflow-hidden rounded-2xl border ${typeConfig.border} ${typeConfig.bg} p-3.5 shadow-2xl backdrop-blur-xl transition-all select-none`}
    >
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 shrink-0 ${typeConfig.iconColor}`}>
          <Icon className="h-5 w-5" />
        </div>

        <div className="flex-1 min-w-0 pr-2">
          {item.title && (
            <h4 className="text-xs font-bold leading-tight mb-0.5 font-sans">
              {item.title}
            </h4>
          )}
          <p className="text-[12px] leading-relaxed font-sans break-words opacity-90">
            {item.message}
          </p>

          {isRateLimit && !isZero && (
            <div className="mt-2.5 flex items-center gap-2">
              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-600 dark:text-amber-300">
                {remainingSec}s restantes
              </span>
              <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-1000 ease-linear rounded-full"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {isZero && (
            <div className="mt-2 flex items-center gap-2">
              <span className="font-mono text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                Bloqueio encerrado
              </span>
            </div>
          )}
        </div>

        <button
          onClick={onDismiss}
          className="shrink-0 rounded-lg p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          aria-label="Fechar notificação"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </motion.div>
  );
}
