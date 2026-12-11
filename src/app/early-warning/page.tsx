import { EarlyWarningClient } from '@/components/EarlyWarningClient';
import { getEarlyWarningData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function EarlyWarningPage() {
  const initial = await getEarlyWarningData({ mode: 'scenario1' });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Early-Warning Analytics &amp; Acceptance Scenario 1
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Strict SQL definition (&lt;85.0% attendance over 2025-10-16..2025-11-14 AND ≥2 active courses declining ≤ -5.0 pts) alongside longitudinal scikit-learn risk scoring and additive log-odds explanations.
        </p>
      </div>

      <EarlyWarningClient
        initialMode="scenario1"
        initialRows={initial.rows}
        counts={initial.counts}
      />
    </div>
  );
}
