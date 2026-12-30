import { useState } from "react";
import type { FormEvent } from "react";
import { normalizeAndValidateUrl } from "../url-validation";

export function UrlForm({
  initialValue = "",
  onSubmit,
  busy = false,
}: {
  initialValue?: string;
  onSubmit: (url: string) => void;
  busy?: boolean;
}) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = normalizeAndValidateUrl(value);
    if (!result.ok) {
      setError(result.message);
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    setError(null);
    onSubmit(result.url);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="w-full">
      <label htmlFor="website-url" className="sr-only">
        Website URL
      </label>
      <div className="audit-input">
        <svg viewBox="0 0 24 24" width="21" height="21" stroke="currentColor" strokeWidth="1.7" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>
        </svg>
        <input
          id="website-url"
          name="url"
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Enter your website URL"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "website-url-error" : undefined}
          disabled={busy}
          // Autofocus only when returning to a preserved URL (e.g. after
          // "Edit URL"), not on a fresh first visit.
          autoFocus={initialValue.trim().length > 0}
        />
        <button
          type="submit"
          disabled={busy}
        >
          Analyze Website
          <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
        </button>
      </div>
      {error && (
        <p
          id="website-url-error"
          role="alert"
          className="mt-2.5 text-left text-sm font-medium text-rose-300"
        >
          {error}
        </p>
      )}
    </form>
  );
}
