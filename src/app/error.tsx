'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { Warning, ArrowClockwise, House } from '@phosphor-icons/react';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Portal Runtime Error:', error);
  }, [error]);

  return (
    <div className="wrap" style={{ maxWidth: 480, padding: '48px 16px' }}>
      <div className="cl-empty is-error" role="alert">
        <Warning size={28} weight="duotone" aria-hidden="true" />
        <h1 style={{ margin: 0, fontSize: 18, color: 'var(--text)' }}>Something went wrong</h1>
        <p>{error.message || 'An unexpected error occurred. Please try again.'}</p>
        <button type="button" onClick={() => reset()} className="btn btn-primary">
          <ArrowClockwise size={18} aria-hidden="true" />
          Try again
        </button>
        <Link href="/" className="btn btn-outline">
          <House size={18} aria-hidden="true" />
          Go home
        </Link>
      </div>
    </div>
  );
}
