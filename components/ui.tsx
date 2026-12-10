"use client";

/** Small hand-rolled primitives shared by the components. Touch targets are at least 44px. */
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

type Variant = "primary" | "secondary" | "danger" | "ghost";

// Colours come from the surrounding accent (`--accent*` in app/globals.css), so a button takes its column's colour.
// Borders use `--accent` (4.9:1 or more on white for every accent) and red-700, for the 3:1 WCAG 1.4.11 asks of a
// control's boundary. Disabled controls are exempt, so a disabled secondary keeps a faint border to look disabled.
// A primary with `aria-disabled` looks disabled too: it stays focusable and hoverable, so it can show a tip saying why.
const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-(--accent) text-white shadow-sm hover:bg-(--accent-strong) disabled:bg-stone-300 disabled:text-stone-600 disabled:shadow-none aria-disabled:bg-stone-300 aria-disabled:text-stone-600 aria-disabled:shadow-none aria-disabled:hover:bg-stone-300",
  secondary: "border border-(--accent) bg-white text-(--accent-strong) hover:bg-(--accent-soft) disabled:border-stone-300 disabled:text-stone-400",
  danger: "border border-red-700 bg-white text-red-700 hover:bg-red-50",
  ghost: "text-(--accent-strong) hover:bg-(--accent-soft)",
};

export function Button({ variant = "secondary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 text-sm font-semibold disabled:cursor-not-allowed aria-disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}

/**
 * A file input whose browse button looks like a secondary Button. Tailwind only sees whole class names in the
 * source, so the `file:` copies can't be derived from VARIANTS.secondary and the Button base: keep them in step.
 */
export const fileInputClass =
  "min-h-11 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-(--accent) file:bg-white file:px-3 file:text-sm file:font-semibold file:text-(--accent-strong) hover:file:bg-(--accent-soft)";

/** A column's colour; see the `accent-*` classes in app/globals.css. Without one, a Panel keeps the surrounding accent. */
type Accent = "monster" | "party" | "situation" | "recommendation";

/** A Panel's frame. Also used by the page's sections that aren't Panels, so every box matches. */
export const panelFrame = "overflow-hidden rounded-md border border-t-4 border-(--accent-line) border-t-(--accent) bg-white shadow-sm";

/** A titled box. Its title names it, so each Panel is a landmark region a screen reader (or a test) can find by name. */
export function Panel({ title, accent, actions, children }: { title: string; accent?: Accent; actions?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={`${accent ? `accent-${accent}` : ""} ${panelFrame}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-(--accent-line) bg-(--accent-soft) px-3 py-2">
        <h2 id={titleId} className="font-semibold text-(--accent-strong)">{title}</h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

// stone-500 is the lightest stone border with the 3:1 WCAG 1.4.11 asks of a field's boundary.
export const inputClass = "min-h-11 w-full rounded border border-stone-500 bg-white px-2 text-sm";
export const labelClass = "flex flex-col gap-1 text-sm";

/** The dark tip box, shared by InfoTip and other hover tips. Position it where it's used. */
export const tooltipClass = "z-20 rounded-md bg-stone-900 p-2 text-xs leading-snug font-normal text-white shadow-lg";

/**
 * A "?" button that explains the control beside it. Hover or keyboard focus shows the tip, and so does a
 * tap, since touch screens have no hover; moving away, Escape or tapping elsewhere hides it.
 *
 * The tip spans the full width of the nearest positioned ancestor and opens below it, so wrap the section
 * it explains in a `relative` element. Panels clip their overflow, so a tip floating beside the button
 * would be cut off at the panel's edge.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  return (
    <>
      <button
        type="button"
        aria-label={`About ${label}`}
        aria-describedby={open ? tipId : undefined}
        // The visible circle is small so it sits beside a label; `after:` pads the hit area to 44px.
        className="relative inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-(--accent) bg-white text-xs font-bold text-(--accent-strong) after:absolute after:-inset-3 hover:bg-(--accent-soft)"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      >
        ?
      </button>
      {open && (
        <span id={tipId} role="tooltip" className={`absolute inset-x-0 top-full mt-1 ${tooltipClass}`}>
          {children}
        </span>
      )}
    </>
  );
}

/** Adds or removes one value, keeping the list's order. For ToggleChip lists. */
export function toggled<T extends string>(list: readonly T[], value: T, on: boolean): T[] {
  return on ? (list.includes(value) ? [...list] : [...list, value]) : list.filter((v) => v !== value);
}

/** A pressed/unpressed button for multi-select lists (conditions, clustered with, terrain). */
export function ToggleChip({
  pressed,
  onToggle,
  className,
  children,
}: {
  pressed: boolean;
  onToggle: (pressed: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button variant={pressed ? "primary" : "secondary"} aria-pressed={pressed} className={className} onClick={() => onToggle(!pressed)}>
      {children}
    </Button>
  );
}

type NumberFieldProps = {
  label: string;
  /** Keeps the label for screen readers only, for a field whose visible label sits beside it. */
  hideLabel?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Drops anything but digits as it's typed or pasted, so the field can't hold a bad value. */
  digitsOnly?: boolean;
} & (
  | { optional: true; value: number | undefined; onChange: (value: number | undefined) => void }
  | { optional?: false; value: number; onChange: (value: number) => void }
);

const WHOLE_NUMBER = /^\d+$/;

function wholeNumberError(text: string, optional: boolean): string | null {
  if (text === "") return optional ? null : "Required";
  if (!WHOLE_NUMBER.test(text) || !Number.isSafeInteger(Number(text))) return "Enter a whole number, 0 or more";
  return null;
}

/**
 * A whole-number input (0 or more). It keeps the typed text, so a bad value stays visible with an
 * inline error instead of being dropped, and only valid numbers reach `onChange`. The error is also
 * set as the input's custom validity, so a surrounding <form> won't submit while it shows.
 */
export function NumberField(props: NumberFieldProps) {
  const { label, hideLabel = false, placeholder, disabled, className = "", digitsOnly = false } = props;
  const [text, setText] = useState(props.value === undefined ? "" : String(props.value));
  // Resync the text when the value changes from outside (React's "adjust state on prop change" pattern).
  const [lastValue, setLastValue] = useState(props.value);
  if (props.value !== lastValue) {
    setLastValue(props.value);
    setText(props.value === undefined ? "" : String(props.value));
  }

  const error = wholeNumberError(text.trim(), props.optional === true);
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.setCustomValidity(error ?? ""), [error]);

  function edit(typed: string) {
    const next = digitsOnly ? typed.replace(/\D/g, "") : typed;
    setText(next);
    const trimmed = next.trim();
    if (wholeNumberError(trimmed, props.optional === true) !== null) return;
    if (trimmed === "") {
      if (props.optional) {
        setLastValue(undefined);
        props.onChange(undefined);
      }
      return;
    }
    const value = Number(trimmed);
    setLastValue(value);
    props.onChange(value);
  }

  return (
    <label className={`${labelClass} ${className}`}>
      {hideLabel ? <span className="sr-only">{label}</span> : label}
      <input
        ref={inputRef}
        className={`${inputClass} ${error ? "border-red-500" : ""}`}
        inputMode="numeric"
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => edit(e.target.value)}
      />
      {error && (
        <span id={errorId} className="text-xs text-red-700">
          {error}
        </span>
      )}
    </label>
  );
}

export function Badge({ tone = "stone", children }: { tone?: "stone" | "amber" | "red" | "green" | "blue"; children: ReactNode }) {
  const tones = {
    stone: "bg-stone-200 text-stone-800",
    amber: "bg-amber-400 text-amber-950",
    red: "bg-red-700 text-white",
    green: "bg-green-700 text-white",
    blue: "bg-blue-700 text-white",
  };
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}
