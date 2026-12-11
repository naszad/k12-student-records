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
    <AskWorkbenchClient
      initialResponse={initialResponse}
      initialLogs={initialLogs}
    />
  );
}
