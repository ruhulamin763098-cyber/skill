import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastMessage } from '../types/studio';

interface ToastListProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastList({ toasts, onDismiss }: ToastListProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-16 right-4 z-50 flex flex-col gap-2 w-80 max-w-[90vw] pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.type === 'success'
            ? CheckCircle2
            : toast.type === 'warning'
              ? AlertTriangle
              : toast.type === 'error'
                ? XCircle
                : Info;

        const borderClass =
          toast.type === 'success'
            ? 'border-emerald-500/40'
            : toast.type === 'warning'
              ? 'border-amber-500/40'
              : toast.type === 'error'
                ? 'border-red-500/45'
                : 'border-cyan-500/40';

        const iconClass =
          toast.type === 'success'
            ? 'text-emerald-600 dark:text-emerald-400'
            : toast.type === 'warning'
              ? 'text-amber-600 dark:text-amber-400'
              : toast.type === 'error'
                ? 'text-red-600 dark:text-red-400'
                : 'text-cyan-600 dark:text-cyan-400';

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto bg-white dark:bg-[#141821] border ${borderClass} rounded-lg p-3 shadow-xl flex items-start gap-2.5`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconClass}`} />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {toast.title}
              </p>
              {toast.description && (
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label={`Dismiss notification: ${toast.title}`}
              className="text-slate-400 hover:text-slate-800 dark:text-slate-500 dark:hover:text-slate-200 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
