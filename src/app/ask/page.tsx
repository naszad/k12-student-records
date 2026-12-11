import { AskWorkbenchClient } from '@/components/AskWorkbenchClient';
import { runNaturalLanguageQuery } from '@/lib/nlq/executor';
import { getRecentNlQueryLogs } from '@/lib/queries';

export const dynamic = 'force-dynamic';

const DEFAULT_QUESTION =
  'Which 10th graders missed more than five days in September but are passing everything?';

export default async function AskPage() {
  const initialResponse = await runNaturalLanguageQuery(DEFAULT_QUESTION);
  const initialLogs = await getRecentNlQueryLogs(10);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Counselor Plain-English Query Workbench (Acceptance Scenario 3)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Translates natural-language counselor questions into inspectable, bounded PostgreSQL queries executed strictly under the read-only{' '}
          <code className="rounded bg-slate-200/70 px-1.5 py-0.5 text-xs font-semibold">
            nlq_reader
          </code>{' '}
          database role.
        </p>
      </div>

      <AskWorkbenchClient
        initialResponse={initialResponse}
        initialLogs={initialLogs}
      />
    </div>
  );
}
