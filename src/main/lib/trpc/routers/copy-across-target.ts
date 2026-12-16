import { z } from 'zod';
import { getDatabase } from '../../db';
import { listProjects } from '../../db/repos/projects';
import { anyCommittableDir } from '../../git/git-utils';
import { frinkUserHome } from '../../platform/frink-home';

/** The items a "copy across" mutation copies. */
export const copyAcrossItems = z
  .array(z.object({ name: z.string(), sourcePath: z.string() }))
  .min(1);

/** Input fields shared by the skills/agents "copy across" mutations (each adds its own item array). */
export const copyAcrossFields = {
  target: z.enum(['global', 'project']),
  projectId: z.string().optional(),
  mode: z.enum(['portable', 'native']).default('portable'),
  activeTool: z.enum(['claude-code', 'cursor']).optional(),
};

export type CopyAcrossResult = {
  copied: string[];
  skipped: string[];
  committedRepo: boolean;
  error?: string;
};

const copyAcrossError = (error: string): CopyAcrossResult => ({
  copied: [],
  skipped: [],
  committedRepo: false,
  error,
});

type CopyTarget = {
  projects: Awaited<ReturnType<typeof listProjects>>;
  /** Set for a project target: where repo-committable files may land. */
  projectPath?: string;
  /** The dir tool folders are joined under: the project, else the user's home. */
  base: string;
};

/** Resolve a copy's destination scope, or the user-facing reason it is invalid. */
async function resolveCopyTarget(input: {
  target: 'global' | 'project';
  projectId?: string;
}): Promise<CopyTarget | { error: string }> {
  const projects = await listProjects(getDatabase());
  if (input.target === 'global') return { projects, base: frinkUserHome() };
  if (!input.projectId) return { error: 'Project ID required' };
  const project = projects.find((p) => p.id === input.projectId);
  if (!project) return { error: 'Project not found' };
  return { projects, projectPath: project.path, base: project.path };
}

type CopyItem = { name: string; sourcePath: string };

/** How one resource kind (skills, agents) is copied; `R` is its source-root guard, `D` a target dir. */
type CopyPlan<R, D> = {
  toolDirs: (base: string) => D[];
  dirPath: (dir: D) => string;
  /** Roots a renderer-supplied source path must stay inside, built from home + every project. */
  sourceRoots: (bases: string[]) => R | Promise<R>;
  copyOne: (item: CopyItem, roots: R, toolDirs: D[]) => Promise<'copied' | 'skipped' | 'failed'>;
};

/** The shared USER-initiated "copy across" flow: resolve the target, copy each item, report the outcome. */
export async function runCopyAcross<R, D>(
  input: { target: 'global' | 'project'; projectId?: string },
  items: CopyItem[],
  plan: CopyPlan<R, D>,
): Promise<CopyAcrossResult> {
  const resolved = await resolveCopyTarget(input);
  if ('error' in resolved) return copyAcrossError(resolved.error);
  const toolDirs = plan.toolDirs(resolved.base);
  if (toolDirs.length === 0) return copyAcrossError('No destination tool');

  const roots = await plan.sourceRoots([frinkUserHome(), ...resolved.projects.map((p) => p.path)]);
  const out: Record<'copied' | 'skipped' | 'failed', string[]> = {
    copied: [],
    skipped: [],
    failed: [],
  };
  for (const item of items) out[await plan.copyOne(item, roots, toolDirs)].push(item.name);

  // Every copy errored → surface the failure, never a false "added to the repo".
  if (out.copied.length === 0 && out.skipped.length === 0) {
    return copyAcrossError(`Could not copy ${out.failed.join(', ')}`);
  }
  const committedRepo =
    resolved.projectPath != null &&
    out.copied.length > 0 &&
    (await anyCommittableDir(resolved.projectPath, toolDirs.map(plan.dirPath)));
  return { copied: out.copied, skipped: out.skipped, committedRepo };
}
