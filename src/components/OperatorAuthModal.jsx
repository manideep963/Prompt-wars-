import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, X } from 'lucide-react';

export default function OperatorAuthModal({
  open,
  onClose,
  onLogin,
  usingDefaultPasscode = true,
}) {
  const [username, setUsername] = useState('commander');
  const [passcode, setPasscode] = useState(null);
  const [showPasscode, setShowPasscode] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const dialogRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const usernameInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const previousFocusRef = useRef(/** @type {HTMLElement | null} */ (null));

  useEffect(() => {
    if (!open) return undefined;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = setTimeout(() => {
      usernameInputRef.current?.focus();
    }, 0);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          /** @type {HTMLElement} */ (last).focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          /** @type {HTMLElement} */ (first).focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const effectivePasscode =
    passcode !== null ? passcode : usingDefaultPasscode ? 'relief-cmd-2026' : '';
  const effectiveShowPasscode =
    showPasscode !== null ? showPasscode : Boolean(usingDefaultPasscode);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await onLogin(username.trim(), effectivePasscode);
      if (!res.ok) {
        setError(res.error || 'Authentication failed.');
      } else {
        setPasscode(null);
        setShowPasscode(null);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="commander-auth-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-sm rounded-xl border border-slate-700 bg-[#0b1220] p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-cyan-400" />
            <h2 id="commander-auth-title" className="text-sm font-bold text-white">
              Commander Authorisation
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign-in dialog"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-xs text-slate-400">
          Backend session authorisation is required for dispatch approvals, inventory changes, and
          emergency state controls.
        </p>

        {usingDefaultPasscode && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
            <div>
              <strong>Demo Credentials:</strong> Username:{' '}
              <code className="font-mono font-semibold text-amber-100">commander</code> · Passcode:{' '}
              <code className="font-mono font-semibold text-amber-100">relief-cmd-2026</code>
            </div>
            <div className="mt-0.5 text-[10px] text-amber-200/80">
              Pre-filled below for testing. Set <code className="font-mono">OPERATOR_PASSCODE</code> in{' '}
              <code className="font-mono">.env</code> to require a custom password.
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          <div>
            <label htmlFor="auth-username" className="block font-medium text-slate-300">
              Operator Username <span className="text-red-300" aria-hidden="true">*</span>
            </label>
            <input
              ref={usernameInputRef}
              id="auth-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              aria-required="true"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'auth-form-error' : undefined}
              autoComplete="username"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="auth-passcode" className="block font-medium text-slate-300">
              Command Passcode <span className="text-red-300" aria-hidden="true">*</span>
            </label>
            <div className="relative mt-1">
              <input
                id="auth-passcode"
                type={effectiveShowPasscode ? 'text' : 'password'}
                value={effectivePasscode}
                onChange={(e) => setPasscode(e.target.value)}
                required
                aria-required="true"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'auth-form-error' : undefined}
                autoComplete="current-password"
                placeholder={usingDefaultPasscode ? 'relief-cmd-2026' : 'Enter commander passcode'}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPasscode(!effectiveShowPasscode)}
                aria-label={effectiveShowPasscode ? 'Hide passcode' : 'Show passcode'}
                aria-pressed={effectiveShowPasscode}
                className="absolute inset-y-0 right-2 flex items-center text-slate-300 hover:text-white"
              >
                {effectiveShowPasscode ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
          </div>

          {error && (
            <p
              id="auth-form-error"
              role="alert"
              className="rounded border border-red-500/40 bg-red-500/15 px-2.5 py-1.5 text-red-200"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            <Lock className="h-3.5 w-3.5" />
            {submitting ? 'Verifying...' : 'Sign In as Commander'}
          </button>
        </form>
      </div>
    </div>
  );
}
