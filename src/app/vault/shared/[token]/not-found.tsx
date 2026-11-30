import { ShieldWarning } from '@phosphor-icons/react/dist/ssr';

export default function SharedLinkNotFound() {
  return (
    <main className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-md shadow-sm border border-gray-200 p-8 text-center max-w-sm">
        <ShieldWarning size={40} weight="duotone" className="text-destructive mx-auto mb-3" aria-hidden="true" />
        <h1 className="text-lg font-bold text-gray-900 mb-1">Link expired or invalid</h1>
        <p className="text-sm text-gray-500">This shareable link is no longer active. Ask the sender for a new one.</p>
      </div>
    </main>
  );
}
