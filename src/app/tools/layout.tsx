import React from 'react';
import s from './tools.module.css';

export default function ToolsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <p className={`wrap ${s.muted}`} style={{ paddingBlock: 'var(--space-4)' }}>
        Resources give an indication only. They are not tax, legal or financial advice, and their rules and figures have not been verified. Banks, providers and authorities make their own decisions.
      </p>
    </>
  );
}
