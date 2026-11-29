import React, { useId } from 'react';

interface FieldProps {
  label: string;
  hint?: string;
  error?: string | null;
  optional?: boolean;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => React.ReactNode;
}

/** Label + control + hint/error, wired for screen readers. Every form in the app uses this. */
export const Field: React.FC<FieldProps> = ({ label, hint, error, optional, children }) => {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className="space-y-1.5 min-w-0">
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-[13px] font-medium text-zinc-200">
        <span>{label}</span>
        {optional && <span className="text-[11px] font-normal text-zinc-500">Optional</span>}
      </label>
      {children({ id, 'aria-describedby': error || hint ? noteId : undefined, 'aria-invalid': error ? true : undefined })}
      {(error || hint) && (
        <p id={noteId} className={`text-xs leading-relaxed text-pretty ${error ? 'text-rose-400' : 'text-zinc-500'}`}>
          {error || hint}
        </p>
      )}
    </div>
  );
};

export const inputClass =
  'w-full min-h-[48px] rounded-2xl bg-white/[0.04] border border-white/10 px-4 text-white placeholder:text-zinc-600 transition-colors focus:outline-none focus:border-white/40 focus:bg-white/[0.06] aria-[invalid=true]:border-rose-500/60 disabled:opacity-50';

export const TextInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className = '', ...rest },
  ref
) {
  return <input ref={ref} className={`${inputClass} ${className}`} {...rest} />;
});

export const TextArea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { className = '', ...rest },
  ref
) {
  return <textarea ref={ref} className={`${inputClass} py-3 resize-none leading-relaxed ${className}`} {...rest} />;
});
