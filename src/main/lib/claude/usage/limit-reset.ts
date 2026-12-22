import { exhaustedWindowsReset } from '../../../../shared/types/rate-limit';
import type { CredentialResult } from '../../credentials';
import { claudeAccountKey } from '../../credentials/detect';
import type { TurnPlan } from '../../limit-waits';
import { planUsageClock } from '../../provider/plan-usage-cache';
import { claudePlanUsage } from './refresh';

/** A plan read older than this may predate the limit, and show no full window. */
const LIMIT_READ_MAX_AGE_MS = 15_000;

type PlanCredential = Pick<CredentialResult, 'token' | 'isApiKey' | 'label' | 'login'>;

/** The plan a Claude turn starts on. */
export function claudeTurnPlan(
  credential: PlanCredential,
  model: string | null,
  liveAccount: () => string | undefined = claudeAccountKey,
): TurnPlan {
  const account = credential.login ?? null;
  const reset = async () => {
    const at = await claudePlanLimitReset(credential, model);
    // The read follows the sign-in, so after a switch it is another account's plan.
    return account === null || (liveAccount() ?? account) === account ? at : null;
  };
  return { account, reset };
}

/** When a chat's full plan resets, for a limit whose own frames gave no time. The shared cache
 * means chats hitting the limit together start one probe; an API key has no plan windows. */
export async function claudePlanLimitReset(
  credential: PlanCredential,
  model: string | null,
): Promise<number | null> {
  if (credential.isApiKey) return null;
  const login = credential.login ?? credential.label;
  const snapshot = await claudePlanUsage.fresh(credential, login, LIMIT_READ_MAX_AGE_MS);
  return snapshot && exhaustedWindowsReset(snapshot.windows, planUsageClock.now(), model);
}
