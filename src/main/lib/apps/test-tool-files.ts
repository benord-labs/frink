import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SafeStorage } from 'electron';
import { stub } from '../browser/test-stub';
import { FRINK_MCP_DIR, mcpCredentialDeps } from '../mcp/config';

type ToolFile = 'config.json' | 'credentials.json';

const pathOf = (name: ToolFile): string => join(FRINK_MCP_DIR, name);

const testKeychain = stub<SafeStorage>({
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`enc:${text}`),
  decryptString: (bytes) => bytes.toString().replace(/^enc:/, ''),
});

/** Starts a test without tool settings in the test file's own Frink home, and with a keychain. */
export function resetToolFiles(): void {
  mcpCredentialDeps.keychain = () => testKeychain;
  rmSync(FRINK_MCP_DIR, { recursive: true, force: true });
}

export const hasToolFiles = (): boolean => existsSync(FRINK_MCP_DIR);

/** What a file holds; empty when there is none. */
export function readToolFile(name: ToolFile): string {
  return existsSync(pathOf(name)) ? readFileSync(pathOf(name), 'utf8') : '';
}

export function writeToolFile(name: ToolFile, text: string): void {
  mkdirSync(FRINK_MCP_DIR, { recursive: true });
  writeFileSync(pathOf(name), text);
}

/** Makes every write to a file fail, or work again. It can still be read. */
export function setWritable(name: ToolFile, writable: boolean): void {
  chmodSync(pathOf(name), writable ? 0o600 : 0o400);
}
