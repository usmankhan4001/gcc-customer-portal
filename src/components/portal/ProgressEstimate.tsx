import { formatDate } from '@/lib/staff/ui';

interface Props {
  company: {
    stage: string;
    estimated_completion_at: Date | null;
    estimate_updated_at: Date | null;
    stage_changed_at: Date;
  };
}

/** The estimated completion date, and when the application's stage or estimate last changed. */
export default function ProgressEstimate({ company }: Props) {
  const { estimated_completion_at: estimate, estimate_updated_at: edited, stage_changed_at: moved } = company;
  const finished = ['documents_delivered', 'cancelled', 'refunded'].includes(company.stage);
  const lastUpdate = edited && edited > moved ? edited : moved;
  return (
    <p style={{ margin: 'var(--space-4) 0 0', fontSize: 14 }}>
      {!finished && (
        <>
          {estimate ? (
            <>
              <strong>Estimated completion: {formatDate(estimate)}</strong> (an estimate, it can change)
            </>
          ) : (
            'No estimated completion date yet.'
          )}
          <br />
        </>
      )}
      Last updated: {formatDate(lastUpdate)}
    </p>
  );
}
