import { Button } from '@benord-labs/frink-primitives';
import { aiProviderMark } from '@/components/AiProviderMark';
import { ProviderPreviewTag } from '@/components/ProviderPreviewTag';
/* eslint-disable max-lines, max-lines-per-function */
import { useSetAtom } from 'jotai';
import { ArrowRightLeft, Check, ChevronDown, Plus, RefreshCw, Settings, User } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useRef } from 'react';
import { LAUNCH_FLAGS } from '../../../../shared/launch-flags';
import {
  AI_PROVIDERS,
  type AiProviderId,
  aiProvider,
  isInstalledAgent,
  selectableProviderIds,
} from '../../../../shared/lib/ai-providers';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';
import {
  agentsSettingsDialogActiveTabAtom,
  agentsSettingsDialogOpenAtom,
  pendingAccountAuthAtom,
} from '../../../lib/atoms';
import { type SwitchTarget, useSwitchChatAccount } from '../../../lib/hooks/chat-account-switch';
import { useNewChatAccount } from '../../../lib/hooks/use-new-chat-account';
import { trpc } from '../../../lib/trpc';
import { cn } from '../../../lib/utils';
import { RetryActionButton } from '../main/active-chat/components/RetryActionButton';
import { HeaderBadge } from './header-badge';

/** Provider glyph for the trigger badge and each dropdown row: Claude shows the generic user icon. */
function ProviderGlyph({ type, className }: { type?: AiProviderId | null; className?: string }) {
  if (aiProvider(type)?.id === 'claude-code') return <User className={className} aria-hidden />;
  const Mark = aiProviderMark(type);
  return <Mark className={className} aria-hidden />;
}

type PickableAccount = { id: string; label: string; type: AiProviderId; isAuthenticated: boolean };

/** One signed-in login under its provider's heading. */
function AccountRow({
  row,
  isActive,
  onPick,
}: {
  row: PickableAccount;
  isActive: boolean;
  onPick: (accountId: string) => void;
}) {
  return (
    <DropdownMenuItem className="gap-2" onSelect={() => onPick(row.id)}>
      <ProviderGlyph type={row.type} className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
        {row.label}
      </span>
      {isActive ? (
        <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="Active" />
      ) : null}
    </DropdownMenuItem>
  );
}

/** Opens Settings → Accounts, where logins are added; no chat surface sets one up itself. */
function useOpenAccountsSettings() {
  const setSettingsActiveTab = useSetAtom(agentsSettingsDialogActiveTabAtom);
  const setSettingsOpen = useSetAtom(agentsSettingsDialogOpenAtom);
  return useCallback(() => {
    setSettingsActiveTab('models');
    setSettingsOpen(true);
  }, [setSettingsActiveTab, setSettingsOpen]);
}

/** The logins a blocked chat (usage limit, or login removed) can move to, or null when it isn't
 *  blocked: its provider's other logins, which resume natively, and every other provider's. */
function recoveryLogins(
  usageLimited: boolean,
  loginRemoved: boolean,
  provider: AiProviderId | undefined,
  currentId: string | undefined,
  all: PickableAccount[],
) {
  if (!loginRemoved && !(usageLimited && currentId)) return null;
  const others = all.filter((a) => a.isAuthenticated && (loginRemoved || a.id !== currentId));
  return {
    sameProvider: others.filter((a) => a.type === provider),
    otherProviders: others.filter((a) => a.type !== provider),
  };
}

/** A chat that resolves no login, or only a stand-in, has had its own login removed. */
export function isLoginRemoved(account: { isBlocked: boolean } | null | undefined) {
  return account === null || Boolean(account?.isBlocked);
}

/** Whether the login this chat ran on is gone, so sending on it could only fail again. */
export function useIsLoginRemoved(chatId: string): boolean {
  return isLoginRemoved(trpc.claudeCode.getResolvedAccount.useQuery({ chatId }).data);
}

/** One menu beside Retry for the other providers' logins, so a long list never crowds the error. */
function ContinueWithMenu({
  accounts,
  disabled,
  onPick,
}: {
  accounts: PickableAccount[];
  disabled: boolean;
  onPick: (row: PickableAccount) => void;
}) {
  return (
    <DropdownMenu>
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="h-7 px-2 gap-1 text-xs text-muted-foreground hover:text-foreground rounded-md"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden />
              <span>Continue with…</span>
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>
          Another provider starts fresh from this chat's recent messages and its plan, and this
          conversation is shared with it.
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64 max-h-72 overflow-y-auto">
        <AccountRows
          accounts={accounts}
          activeId=""
          onPick={(id) => {
            const row = accounts.find((a) => a.id === id);
            if (row) onPick(row);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Beside Retry on a blocked chat: retry on another login of its provider, continue on another
 *  provider (not while a Flow runs it), or add a login. No confirm: the click is the intent. */
export function ContinueAfterUsageLimit({
  chatId,
  usageLimited,
  onRetry,
  sameProviderOnly = false,
}: {
  chatId: string;
  usageLimited: boolean;
  onRetry: () => void;
  sameProviderOnly?: boolean;
}) {
  const openAccountsSettings = useOpenAccountsSettings();
  const { switchTo, isSwitching } = useSwitchChatAccount(chatId);
  // The chat's own provider, since a chat whose provider has no login left resolves no account.
  const { data: chat } = trpc.chats.get.useQuery({ id: chatId });
  const { data: account } = trpc.claudeCode.getResolvedAccount.useQuery({ chatId });
  const { data: accounts = [] } = trpc.claudeCode.listAccounts.useQuery();
  const provider = aiProvider(chat?.provider)?.id;
  const loginRemoved = isLoginRemoved(account);
  // The retry waits until this chat's new login is read back, so it sends with that login's state.
  const pendingRetryFor = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingRetryFor.current || account?.id !== pendingRetryFor.current || loginRemoved) return;
    pendingRetryFor.current = null;
    onRetry();
  }, [account?.id, loginRemoved, onRetry]);
  const logins = chat
    ? recoveryLogins(usageLimited, loginRemoved, provider, account?.id, accounts)
    : null;
  if (!logins) return null;
  const retry = (row: SwitchTarget) =>
    void switchTo(row, { ask: false, onSwitched: () => (pendingRetryFor.current = row.id) });
  const addLabel =
    loginRemoved && provider ? `Sign in to ${AI_PROVIDERS[provider].name}…` : 'Add account…';
  return (
    <>
      {logins.sameProvider.length === 0 ? (
        <RetryActionButton
          icon={Plus}
          onClick={openAccountsSettings}
          ariaLabel={addLabel}
          label={addLabel}
        />
      ) : (
        logins.sameProvider.map((a) => (
          <RetryActionButton
            key={a.id}
            onClick={() => retry(a)}
            disabled={isSwitching}
            ariaLabel={`Retry with ${a.label}`}
            label={`Retry with ${a.label}`}
            tooltipText={`The conversation continues on ${a.label}, and this chat stays on that login.`}
          />
        ))
      )}
      {!sameProviderOnly && logins.otherProviders.length > 0 ? (
        <ContinueWithMenu accounts={logins.otherProviders} disabled={isSwitching} onPick={retry} />
      ) : null}
    </>
  );
}

/** A chat tooltip's scope line: the login it always uses, or that its login was removed. */
function chatScope(label: string, resolved?: { isBlocked?: boolean } | null) {
  return resolved?.isBlocked ? "This chat's login was removed" : `This chat uses ${label}`;
}

/** The new-chat tooltip's scope line: where the shown login comes from. */
function newChatScope(isPicked: boolean, projectId?: string, isProjectOverride?: boolean) {
  if (isPicked) return 'Chosen for this chat';
  if (isProjectOverride) return 'Project-specific account';
  return projectId ? 'Workspace default for this project' : 'Default account';
}

/** Signed-in logins, grouped by provider, for the new-chat picker. */
function groupSignedIn(accounts: PickableAccount[]) {
  const signedIn = accounts
    .filter((a) => a.isAuthenticated)
    .sort((a, b) => a.label.localeCompare(b.label));
  return selectableProviderIds(LAUNCH_FLAGS, window.desktopApi?.platform)
    .map((type) => ({ type, rows: signedIn.filter((a) => a.type === type) }))
    .filter((group) => group.rows.length > 0);
}

type ShownAccount = {
  label: string;
  type?: AiProviderId | null;
  isAuthenticated: boolean;
  source?: string | null;
  isProjectOverride?: boolean;
  isBlocked?: boolean;
};

/** The badge's provider, tooltip scope and hint lines, and aria-label, for a chat or a new chat. */
function badgeCopy(
  account: ShownAccount,
  chatId: string | undefined,
  isPicked: boolean,
  projectId?: string,
) {
  const providerLabel = AI_PROVIDERS[account.type ?? 'claude-code'].name;
  const menuLabel = `AI accounts menu, ${account.label}, ${providerLabel}`;
  if (chatId) {
    return {
      providerLabel,
      scope: chatScope(account.label, account),
      hint: 'Pick another account here to switch this chat.',
      ariaLabel: menuLabel,
    };
  }
  return {
    providerLabel,
    scope: newChatScope(isPicked, projectId, account.isProjectOverride),
    hint: 'Your choice applies to this new chat only.',
    ariaLabel: account.isProjectOverride ? `${menuLabel}, project-specific default` : menuLabel,
  };
}

/** Signed-in logins under their provider headings, for picking a chat's login. */
function AccountRows({
  accounts,
  activeId,
  onPick,
}: {
  accounts: PickableAccount[];
  activeId: string;
  onPick: (accountId: string) => void;
}) {
  const groups = groupSignedIn(accounts);
  if (groups.length === 0) {
    return <div className="px-2 py-1.5 text-xs text-muted-foreground">No signed-in accounts.</div>;
  }
  return groups.map((group) => (
    <Fragment key={group.type}>
      <DropdownMenuLabel className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground leading-snug">
        {AI_PROVIDERS[group.type].name}
        <ProviderPreviewTag provider={group.type} />
      </DropdownMenuLabel>
      {group.rows.map((a) => (
        <AccountRow key={a.id} row={a} isActive={a.id === activeId} onPick={onPick} />
      ))}
    </Fragment>
  ));
}

/** The provider row of a passthrough login (one Frink stores no token for), else undefined. */
function passthroughRow(account: ShownAccount) {
  const row = aiProvider(account.type);
  return row && account.source === row.passthroughSource ? row : undefined;
}

/** What Reconnect brings back: "Claude Code login", "OpenAI login", or an installed agent's name. */
function reconnectName(row: NonNullable<ReturnType<typeof passthroughRow>>): string {
  if (isInstalledAgent(row)) return row.name;
  return `${row.id === 'claude-code' ? row.longName : row.name} login`;
}

/** Why a signed-out login needs action. */
function signedOutText(account: ShownAccount): string {
  const row = passthroughRow(account);
  if (!row) return 'Not authenticated on this machine — open Settings to update the API key.';
  if (isInstalledAgent(row)) {
    return `${row.name} is no longer installed on this computer. Click for the Reconnect option.`;
  }
  return `${reconnectName(row)} expired on this machine. Click for the Reconnect option.`;
}

/** The badge tooltip: the login, its provider and scope, and why a signed-out login needs action. */
function AccountTooltipBody({
  account,
  providerLabel,
  scope,
  hint,
}: {
  account: ShownAccount;
  providerLabel: string;
  scope: string;
  hint: string;
}) {
  return (
    <div className="text-xs max-w-64">
      <div className="font-medium">{account.label}</div>
      <div className="text-muted-foreground">{providerLabel}</div>
      <div className="text-muted-foreground">{scope}</div>
      {!account.isAuthenticated && (
        <div className="text-warning mt-1">{signedOutText(account)}</div>
      )}
      <div className="text-muted-foreground mt-1.5 pt-1.5 border-t border-border/60">
        Click for menu. {hint}
      </div>
    </div>
  );
}

/** Re-runs the sign-in for an expired passthrough login; nothing for any other login. */
function ReconnectItem({ account }: { account: ShownAccount }) {
  const setPendingAccountAuth = useSetAtom(pendingAccountAuthAtom);
  const row = passthroughRow(account);
  if (!row || account.isAuthenticated) return null;
  return (
    <DropdownMenuItem
      className="text-xs gap-2 text-foreground"
      onSelect={() =>
        setPendingAccountAuth({
          mode: 'reauth',
          accountLabel: account.label,
          returnToSettings: false,
          provider: row.id,
        })
      }
    >
      <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>Reconnect {reconnectName(row)}</span>
    </DropdownMenuItem>
  );
}

type AccountIndicatorProps = {
  /** Chat ID — used to resolve the account for an existing chat. */
  chatId?: string;
  /** Project ID — used to resolve the account for a new chat (before a chat exists). */
  projectId?: string;
};

/** The active AI account. In a chat a row moves the chat to that login in place (another provider
 *  confirms first); before a chat exists a row picks the login for that new chat only. */
export const AccountIndicator = memo(function AccountIndicator({
  chatId,
  projectId,
}: AccountIndicatorProps) {
  const handleOpenAccountsSettings = useOpenAccountsSettings();
  const chatAccount = trpc.claudeCode.getResolvedAccount.useQuery(
    { chatId },
    { staleTime: 30000, enabled: Boolean(chatId) },
  );
  const draft = useNewChatAccount(projectId, undefined, !chatId);
  const badgeRef = useRef<HTMLButtonElement | HTMLDivElement>(null);
  const switcher = useSwitchChatAccount(chatId, badgeRef);
  const account = chatId ? chatAccount.data : draft.account;

  if (!account) return null;

  const copy = badgeCopy(account, chatId, Boolean(draft.pickedAccountId), projectId);

  const pickForChat = (accountId: string) => {
    // A blocked chat's checked row is a stand-in, so picking it is still a real switch.
    if (accountId === account.id && !chatAccount.data?.isBlocked) return;
    const row = draft.accounts.find((a) => a.id === accountId);
    if (row) void switcher.switchTo(row);
  };

  return (
    <DropdownMenu>
      {switcher.confirmDialog}
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <HeaderBadge
              ref={badgeRef}
              variant="menuTrigger"
              aria-label={copy.ariaLabel}
              // Styled like the pane's icon buttons beside it (24px ghost, foreground icon); as a
              // glyph it is the same 24px square.
              className={cn(
                'h-6 gap-1.5 max-w-[min(14rem,100%)] rounded-md bg-transparent px-1.5 py-0 text-left text-foreground',
                '@max-[18.5rem]/pane-header:w-6 @max-[18.5rem]/pane-header:justify-center @max-[18.5rem]/pane-header:px-0',
                !account.isAuthenticated && 'text-warning bg-[hsl(var(--status-warning)/0.1)]',
              )}
            >
              <ProviderGlyph
                type={account.type}
                className="h-3 w-3 shrink-0 self-center @max-[18.5rem]/pane-header:h-4 @max-[18.5rem]/pane-header:w-4"
              />
              {/* Inside a pane header the provider, then the label, shed so the badge ends as a glyph square. */}
              <span className="min-w-0 flex-1 truncate text-left text-[11px] font-medium leading-tight @max-[18.5rem]/pane-header:hidden">
                {account.label}
                <span className="font-normal text-muted-foreground @max-[26rem]/pane-header:hidden">
                  {' '}
                  - {copy.providerLabel}
                </span>
              </span>
              <ChevronDown
                className="h-3 w-3 shrink-0 self-center opacity-60 @max-[18.5rem]/pane-header:hidden"
                aria-hidden
              />
            </HeaderBadge>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <AccountTooltipBody
            account={account}
            providerLabel={copy.providerLabel}
            scope={copy.scope}
            hint={copy.hint}
          />
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={6}
        className="w-64 max-h-72 overflow-y-auto"
      >
        <AccountRows
          accounts={draft.accounts}
          activeId={account.id}
          onPick={chatId ? pickForChat : draft.pickAccount}
        />
        <DropdownMenuSeparator />
        <ReconnectItem account={account} />
        <DropdownMenuItem className="text-xs gap-2" onSelect={handleOpenAccountsSettings}>
          <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>Manage accounts…</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
