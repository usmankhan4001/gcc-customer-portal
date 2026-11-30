import { ShieldWarning } from '@phosphor-icons/react/dist/ssr';

export default function SharedLinkNotFound() {
  return (
    <main id="main-content" className="wrap" style={{ maxWidth: 480, padding: '48px 16px' }}>
      <div className="cl-empty">
        <ShieldWarning size={40} weight="duotone" style={{ color: 'var(--danger)' }} aria-hidden="true" />
        <h1 style={{ margin: 0, fontSize: 18, color: 'var(--text)' }}>Link expired or invalid</h1>
        <p>This shareable link is no longer active. Ask the sender for a new one.</p>
      </div>
    </main>
  );
}
