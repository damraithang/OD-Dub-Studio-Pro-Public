import React from 'react';
import { CheckCircle2, AlertTriangle, Info } from 'lucide-react';

export default function Toast({ toast }) {
  if (!toast) return null;

  const isError = toast.type === 'error';
  const isWarning = toast.type === 'warning';
  const isSuccess = toast.type === 'success';

  return (
    <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[90] pointer-events-none">
      <div
        className={[
          'v30-popover-anim pointer-events-auto flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 backdrop-blur-2xl text-[12.5px] font-medium max-w-lg khmer-safe',
          isError
            ? 'bg-[#251317]/88 border-[#FF453A]/55 text-rose-100 shadow-[0_18px_48px_rgba(0,0,0,0.65),0_0_24px_rgba(255,69,58,0.22)]'
            : isWarning
              ? 'bg-[#261d10]/88 border-[#FF9F0A]/55 text-amber-100 shadow-[0_18px_48px_rgba(0,0,0,0.65),0_0_24px_rgba(255,159,10,0.20)]'
              : isSuccess
                ? 'bg-[#12261c]/88 border-[#30D158]/55 text-emerald-100 shadow-[0_18px_48px_rgba(0,0,0,0.65),0_0_24px_rgba(48,209,88,0.22)]'
                : 'bg-[#1e2129]/88 border-white/[0.18] text-white shadow-[0_18px_48px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.20)]'
        ].join(' ')}
      >
        {isError ? (
          <AlertTriangle className="w-4 h-4 text-[#FF453A] shrink-0" />
        ) : isWarning ? (
          <AlertTriangle className="w-4 h-4 text-[#FF9F0A] shrink-0" />
        ) : isSuccess ? (
          <CheckCircle2 className="w-4 h-4 text-[#30D158] shrink-0" />
        ) : (
          <Info className="w-4 h-4 text-[#0A84FF] shrink-0" />
        )}
        <span>{toast.message}</span>
      </div>
    </div>
  );
}
