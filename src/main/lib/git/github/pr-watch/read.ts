import { z } from 'zod';
import { execWithShellEnv } from '../../shell-env';
import { parseChecks } from '../github';
import { type CheckItem, GHPRResponseSchema } from '../types';

const PR_FIELDS =
  'number,title,url,state,isDraft,headRefOid,headRefName,baseRefName,mergeable,statusCheckRollup,reviews,author,createdAt,mergedAt';
/** Reviewers whose text may reach the agent: people with write access to the repository. */
const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const LoginSchema = z.object({ login: z.string() });
const PrSchema = GHPRResponseSchema.pick({
  number: true,
  title: true,
  url: true,
  state: true,
  isDraft: true,
  statusCheckRollup: true,
}).extend({
  headRefOid: z.string(),
  headRefName: z.string(),
  baseRefName: z.string(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']).catch('UNKNOWN'),
  reviews: z.array(
    z.object({
      id: z.string(),
      author: LoginSchema.nullable(),
      authorAssociation: z.string(),
      state: z.string(),
      body: z.string(),
      submittedAt: z.string().nullable(),
    }),
  ),
  author: LoginSchema,
  createdAt: z.string(),
  mergedAt: z.string().nullable(),
});

export type PrReview = {
  id: string;
  author: string;
  trusted: boolean;
  bot: boolean;
  state: string;
  body: string;
  at: string;
};

export type PrRead = {
  number: number;
  title: string;
  url: string;
  repo: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  headSha: string;
  headRef: string;
  baseRef: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  checks: CheckItem[];
  reviews: PrReview[];
  author: string;
  createdAt: string;
  mergedAt: string | null;
};

/** Checks on the base branch's tip: failing ones are not a PR's doing, running ones are unknown. */
export type BaseChecks = { failing: string[]; pending: string[] };

export type GhErrorKind = 'missing' | 'signed-out' | 'not-found' | 'rate-limited' | 'offline';

export class GhReadError extends Error {
  constructor(
    readonly kind: GhErrorKind,
    message: string,
  ) {
    super(message);
  }
}

const GH_ERRORS: Array<[GhErrorKind, RegExp, string]> = [
  [
    'signed-out',
    /gh auth login|not logged in|authentication|HTTP 401/i,
    'GitHub CLI (gh) is signed out. Run gh auth login.',
  ],
  [
    'rate-limited',
    /rate limit|HTTP 429/i,
    'GitHub is limiting requests. Frink tries again shortly.',
  ],
  [
    'not-found',
    /could not resolve|not found|HTTP 404/i,
    "GitHub can't find this pull request, or this account can't see it.",
  ],
];

/** What a failed `gh` run carries: the spawn error code (or exit status), stderr and message. */
const GhFailureSchema = z
  .object({
    code: z.union([z.string(), z.number()]).optional(),
    stderr: z.string().optional(),
    message: z.string().optional(),
  })
  .catch({});
type GhFailure = z.infer<typeof GhFailureSchema>;

/** Names the cause so the UI can say what to fix; anything unrecognised is a network problem. */
export function classifyGhError(failure: GhFailure): GhReadError {
  if (failure.code === 'ENOENT') {
    return new GhReadError('missing', 'GitHub CLI (gh) is not installed.');
  }
  const text = `${failure.stderr ?? ''} ${failure.message ?? ''}`;
  const match = GH_ERRORS.find(([, pattern]) => pattern.test(text));
  return match
    ? new GhReadError(match[0], match[2])
    : new GhReadError('offline', "Frink couldn't reach GitHub. It tries again shortly.");
}

async function gh(args: string[]): Promise<string> {
  try {
    // FRINK_GH_PATH points at a GitHub CLI that is not first on PATH (or a scripted stand-in).
    const { stdout } = await execWithShellEnv(process.env.FRINK_GH_PATH || 'gh', args, {
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    throw classifyGhError(GhFailureSchema.parse(error));
  }
}

async function ghJson<T>(schema: z.ZodType<T>, args: string[]): Promise<T> {
  return schema.parse(JSON.parse(await gh(args)));
}

/** Every page of a list: `--paginate` with a `--jq` filter that prints one JSON object per line. */
async function ghJsonLines<T>(schema: z.ZodType<T>, path: string, filter: string): Promise<T[]> {
  const out = await gh(['api', '--paginate', path, '--jq', filter]);
  const lines = out.split('\n').filter((line) => line.trim() !== '');
  return lines.map((line) => schema.parse(JSON.parse(line)));
}

export function repoOfPrUrl(url: string): string | null {
  return url.match(/^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+/)?.[1] ?? null;
}

export async function readPullRequest(url: string): Promise<PrRead> {
  const raw = await ghJson(PrSchema, ['pr', 'view', url, '--json', PR_FIELDS]);
  return {
    number: raw.number,
    title: raw.title,
    url: raw.url,
    repo: repoOfPrUrl(raw.url) ?? '',
    state: raw.state,
    isDraft: raw.isDraft,
    headSha: raw.headRefOid,
    headRef: raw.headRefName,
    baseRef: raw.baseRefName,
    mergeable: raw.mergeable,
    checks: parseChecks(raw.statusCheckRollup),
    reviews: raw.reviews.map((review) => ({
      id: review.id,
      author: review.author?.login ?? 'someone',
      trusted: TRUSTED_ASSOCIATIONS.has(review.authorAssociation),
      bot: false,
      state: review.state,
      body: review.body,
      at: review.submittedAt ?? '',
    })),
    author: raw.author.login,
    createdAt: raw.createdAt,
    mergedAt: raw.mergedAt,
  };
}

/** Review bots (installed GitHub Apps) carry no repository role; only the REST API says Bot. */
export async function markBotReviews(read: PrRead): Promise<PrRead> {
  const bots = await ghJsonLines(
    z.object({ login: z.string() }),
    `repos/${read.repo}/pulls/${read.number}/reviews?per_page=100`,
    '.[] | select(.user.type == "Bot") | {login: .user.login}',
  );
  const logins = new Set(bots.map(({ login }) => login.replace(/\[bot\]$/, '')));
  return {
    ...read,
    reviews: read.reviews.map((review) =>
      logins.has(review.author) ? { ...review, trusted: true, bot: true } : review,
    ),
  };
}

const BaseCheckSchema = z.object({ name: z.string(), done: z.boolean(), failed: z.boolean() });

export async function readBaseChecks(repo: string, baseRef: string): Promise<BaseChecks> {
  const commit = `repos/${repo}/commits/${baseRef}`;
  const [runs, statuses] = await Promise.all([
    ghJsonLines(
      BaseCheckSchema,
      `${commit}/check-runs?filter=latest&per_page=100`,
      '.check_runs[] | {name, done: (.status == "completed"), failed: (.conclusion as $c | ["failure","timed_out","startup_failure","stale"] | index($c) != null)}',
    ),
    ghJsonLines(
      BaseCheckSchema,
      `${commit}/status?per_page=100`,
      '.statuses[] | {name: .context, done: (.state != "pending"), failed: (.state == "failure" or .state == "error")}',
    ),
  ]);
  const all = [...runs, ...statuses];
  return {
    failing: all.filter((check) => check.failed).map((check) => check.name),
    pending: all.filter((check) => !check.done).map((check) => check.name),
  };
}

export async function readViewer(): Promise<string> {
  return (await gh(['api', 'user', '--jq', '.login'])).trim();
}
