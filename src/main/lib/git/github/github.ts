import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { execWithShellEnv } from '../shell-env';
import { branchExistsOnRemote } from '../worktree';
import {
  type CheckItem,
  type GHPRResponse,
  GHPRResponseSchema,
  GHRepoResponseSchema,
  type GitHubStatus,
} from './types';

const execFileAsync = promisify(execFile);

// Cache for GitHub status (10 second TTL)
const cache = new Map<string, { data: GitHubStatus; timestamp: number }>();
const CACHE_TTL_MS = 10_000;

/**
 * Fetches GitHub PR status for a worktree using the `gh` CLI.
 * Returns null if `gh` is not installed, not authenticated, or on error.
 * Results are cached for 10 seconds.
 */
export async function fetchGitHubPRStatus(worktreePath: string): Promise<GitHubStatus | null> {
  // Check cache first
  const cached = cache.get(worktreePath);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    // First, get the repo URL
    const repoUrl = await getRepoUrl(worktreePath);
    if (!repoUrl) {
      return null;
    }

    // Get current branch name
    const { stdout: branchOutput } = await execFileAsync(
      'git',
      ['rev-parse', '--abbrev-ref', 'HEAD'],
      { cwd: worktreePath },
    );
    const branchName = branchOutput.trim();

    // Check if branch exists on remote and get PR info in parallel
    const [branchCheck, prInfo] = await Promise.all([
      branchExistsOnRemote(worktreePath, branchName),
      getPRForBranch(worktreePath, branchName),
    ]);

    // Convert result to boolean - only "exists" is true
    // "not_found" and "error" both mean we can't confirm it exists
    const existsOnRemote = branchCheck.status === 'exists';

    const result: GitHubStatus = {
      pr: prInfo,
      repoUrl,
      branchExistsOnRemote: existsOnRemote,
      lastRefreshed: Date.now(),
    };

    // Cache the result
    cache.set(worktreePath, { data: result, timestamp: Date.now() });

    return result;
  } catch {
    // Any error (gh not installed, not auth'd, etc.) - return null
    return null;
  }
}

async function getRepoUrl(worktreePath: string): Promise<string | null> {
  try {
    const { stdout } = await execWithShellEnv('gh', ['repo', 'view', '--json', 'url'], {
      cwd: worktreePath,
    });
    const raw = JSON.parse(stdout);
    const result = GHRepoResponseSchema.safeParse(raw);
    if (!result.success) {
      return null;
    }
    return result.data.url;
  } catch {
    return null;
  }
}

async function getPRForBranch(worktreePath: string, branch: string): Promise<GitHubStatus['pr']> {
  try {
    // Use execWithShellEnv to handle macOS GUI app PATH issues
    const { stdout } = await execWithShellEnv(
      'gh',
      [
        'pr',
        'view',
        branch,
        '--json',
        'number,title,url,state,isDraft,mergedAt,additions,deletions,reviewDecision,statusCheckRollup,mergeable',
      ],
      { cwd: worktreePath },
    );
    const raw = JSON.parse(stdout);
    const result = GHPRResponseSchema.safeParse(raw);
    if (!result.success) {
      throw new Error('PR schema validation failed');
    }
    const data = result.data;

    const checks = parseChecks(data.statusCheckRollup);

    return {
      number: data.number,
      title: data.title,
      url: data.url,
      state: mapPRState(data.state, data.isDraft),
      mergedAt: data.mergedAt ? new Date(data.mergedAt).getTime() : undefined,
      additions: data.additions,
      deletions: data.deletions,
      reviewDecision: mapReviewDecision(data.reviewDecision),
      checksStatus: computeChecksStatus(checks),
      checks,
      mergeable: data.mergeable,
    };
  } catch (error) {
    // "no pull requests found" is not an error - just no PR
    if (error instanceof Error && error.message.includes('no pull requests found')) {
      return null;
    }
    // Re-throw other errors to be caught by parent
    throw error;
  }
}

function mapPRState(
  state: GHPRResponse['state'],
  isDraft: boolean,
): NonNullable<GitHubStatus['pr']>['state'] {
  if (state === 'MERGED') return 'merged';
  if (state === 'CLOSED') return 'closed';
  if (isDraft) return 'draft';
  return 'open';
}

function mapReviewDecision(
  decision: GHPRResponse['reviewDecision'],
): NonNullable<GitHubStatus['pr']>['reviewDecision'] {
  if (decision === 'APPROVED') return 'approved';
  if (decision === 'CHANGES_REQUESTED') return 'changes_requested';
  return 'pending';
}

const FAILED_STATES = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'STALE']);
const SKIPPED_STATES = new Set(['SKIPPED', 'NEUTRAL']);

/** A CheckRun's conclusion or a StatusContext's state; anything unknown is still running. */
function checkStatus(raw = ''): CheckItem['status'] {
  if (raw === 'SUCCESS') return 'success';
  if (FAILED_STATES.has(raw)) return 'failure';
  if (SKIPPED_STATES.has(raw)) return 'skipped';
  return raw === 'CANCELLED' ? 'cancelled' : 'pending';
}

export function parseChecks(rollup: GHPRResponse['statusCheckRollup']): CheckItem[] {
  return (rollup ?? []).map((ctx) => ({
    name: ctx.name || ctx.context || 'Unknown check',
    status: checkStatus(ctx.state || ctx.conclusion),
    url: ctx.detailsUrl || ctx.targetUrl,
  }));
}

function computeChecksStatus(checks: CheckItem[]): NonNullable<GitHubStatus['pr']>['checksStatus'] {
  if (checks.length === 0) return 'none';
  if (checks.some((check) => check.status === 'failure')) return 'failure';
  if (checks.some((check) => check.status === 'pending')) return 'pending';
  return 'success';
}
