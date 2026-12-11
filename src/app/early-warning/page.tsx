import { EarlyWarningClient } from '@/components/EarlyWarningClient';
import { getEarlyWarningData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function EarlyWarningPage() {
  const initial = await getEarlyWarningData({ mode: 'scenario1' });

  return (
    <EarlyWarningClient
      initialMode="scenario1"
      initialRows={initial.rows}
      counts={initial.counts}
    />
  );
}
