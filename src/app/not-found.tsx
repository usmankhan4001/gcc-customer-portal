import Link from 'next/link';
import { MapPin } from '@phosphor-icons/react/dist/ssr';

export default function NotFound() {
  return (
    <main id="main-content" className="wrap" style={{ maxWidth: 480, padding: '48px 16px' }}>
      <div className="cl-empty">
        <MapPin size={28} weight="duotone" aria-hidden="true" />
        <h1 style={{ margin: 0, fontSize: 18, color: 'var(--text)' }}>Page not found</h1>
        <p>The page you&apos;re looking for doesn&apos;t exist or has been moved.</p>
        <Link href="/" className="btn btn-primary">
          Go home
        </Link>
      </div>
    </main>
  );
}
