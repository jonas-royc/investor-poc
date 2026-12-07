"use client";

import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "./ui";

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  disabled,
  placeholder,
  autoFocus,
  footer,
  size = "md",
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  busy?: boolean;
  disabled?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  footer?: ReactNode;
  size?: "md" | "lg";
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [value]);

  const canSend = value.trim().length > 0 && !disabled && !busy;

  return (
    <div
      className={cn(
        "rounded-[22px] border border-line-strong bg-white shadow-[0_2px_12px_rgba(0,0,0,0.04)] transition-shadow focus-within:border-gray-400 focus-within:shadow-[0_4px_20px_rgba(0,0,0,0.07)]",
      )}
    >
      <textarea
        ref={ref}
        rows={size === "lg" ? 3 : 1}
        value={value}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) onSubmit();
          }
        }}
        className={cn(
          "block w-full resize-none bg-transparent px-5 text-[15px] text-ink outline-none placeholder:text-faint",
          size === "lg" ? "pt-4 min-h-[88px]" : "pt-3.5",
        )}
      />
      <div className="flex items-center justify-between gap-2 px-3 pb-3 pt-1">
        <div className="min-w-0 pl-2 text-xs text-faint">{footer}</div>
        {busy && onStop ? (
          <button
            onClick={onStop}
            title="Stop"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white hover:bg-ink-soft"
          >
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button
            onClick={onSubmit}
            disabled={!canSend}
            title="Send"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-accent text-white transition-colors hover:bg-accent-hover disabled:bg-gray-400 disabled:text-white"
          >
            <ArrowUp size={18} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </div>
  );
}
