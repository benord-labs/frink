import { readFileSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ensureDirExistsAsync } from '../fs-helpers';
import {
  isSafeConfiguredWorktreeBasePath,
  normalizeWorktreeBasePath,
} from './base-path-validation';
import { frinkUserHome } from '../platform/frink-home';

export const DEFAULT_WORKTREE_BASE_PATH = path.join(frinkUserHome(), '.frink', 'worktrees');
const FRINK_WORKTREE_CONFIG_DIR = path.join(frinkUserHome(), '.frink', 'worktrees');
export const FRINK_WORKTREE_CONFIG_PATH = path.join(FRINK_WORKTREE_CONFIG_DIR, 'config.json');
export const WORKTREE_CONFIG_VERSION = 1;

type FrinkWorktreeConfig = {
  version: number;
  worktreeBasePath?: string;
};

const DEFAULT_CONFIG: FrinkWorktreeConfig = {
  version: WORKTREE_CONFIG_VERSION,
};

function readWorktreeBaseConfig(): FrinkWorktreeConfig {
  try {
    const content = readFileSync(FRINK_WORKTREE_CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(content) as FrinkWorktreeConfig;
    if (parsed.version !== WORKTREE_CONFIG_VERSION) {
      const migrated = { ...parsed, version: WORKTREE_CONFIG_VERSION };
      try {
        writeFileSync(FRINK_WORKTREE_CONFIG_PATH, JSON.stringify(migrated, null, 2), 'utf-8');
      } catch {
        // Best-effort migration persist. Continue using migrated config in-memory.
      }
      return migrated;
    }
    return parsed;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

async function writeWorktreeBaseConfig(config: FrinkWorktreeConfig): Promise<void> {
  await ensureDirExistsAsync(FRINK_WORKTREE_CONFIG_DIR);
  await fs.writeFile(FRINK_WORKTREE_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
}

function getConfiguredWorktreeBasePath(): string | null {
  const config = readWorktreeBaseConfig();
  if (!config.worktreeBasePath) {
    return null;
  }
  if (!isSafeConfiguredWorktreeBasePath(config.worktreeBasePath)) {
    // biome-ignore lint/suspicious/noConsole: warn and safely ignore malformed manual config edits
    console.warn('[worktree-base-config] Ignoring invalid configured worktree base path');
    return null;
  }
  return normalizeWorktreeBasePath(config.worktreeBasePath);
}

export async function resolveWorktreeBasePath(): Promise<string> {
  return resolveWorktreeBasePathSync();
}

export function resolveWorktreeBasePathSync(): string {
  const configuredPath = getConfiguredWorktreeBasePath();
  return configuredPath ?? DEFAULT_WORKTREE_BASE_PATH;
}

export async function setWorktreeBasePath(basePath: string): Promise<string> {
  const normalized = normalizeWorktreeBasePath(basePath);
  const config = readWorktreeBaseConfig();
  await writeWorktreeBaseConfig({
    ...config,
    version: WORKTREE_CONFIG_VERSION,
    worktreeBasePath: normalized,
  });
  return normalized;
}

export async function resetWorktreeBasePath(): Promise<void> {
  const config = readWorktreeBaseConfig();
  delete config.worktreeBasePath;
  await writeWorktreeBaseConfig({
    ...config,
    version: WORKTREE_CONFIG_VERSION,
  });
}
