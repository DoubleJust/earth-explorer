import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { Toast } from '../hooks/useToasts';

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none absolute top-20 left-1/2 z-40 flex w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 sm:top-4">
      {toasts.map((t) => {
        const Icon = t.tone === 'error' ? AlertTriangle : t.tone === 'success' ? CheckCircle2 : Info;
        const color = t.tone === 'error' ? 'text-amber-300' : t.tone === 'success' ? 'text-emerald-300' : 'text-cyan-300';
        return (
          <div key={t.id} role="status" className="glass pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 text-sm">
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
            <span className="flex-1 text-slate-100">{t.message}</span>
            <button onClick={() => onDismiss(t.id)} className="text-slate-400 hover:text-white" aria-label="關閉">
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
