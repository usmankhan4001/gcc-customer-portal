export default function Loading() {
  return (
    <div className="wrap cl-skeleton" style={{ padding: 16 }} role="status">
      <span className="sr-only">Loading</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="cl-skeleton-row" aria-hidden="true" />
      ))}
    </div>
  );
}
