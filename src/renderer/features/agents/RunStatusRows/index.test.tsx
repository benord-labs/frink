// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../../../components/ui/tooltip';
import { chatPanelsAtomFamily } from '../../../lib/atoms/side-panel-dock';
import {
  agentActivityAtomFamily,
  agentChatIndexAtom,
  wakeHeldAtomFamily,
} from '../../../lib/stores/active-transport-registry';
import type { WakeHoldItem } from '../../../../shared/types/wake-hold';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { RunStatusRows } from './index';

const sendStopMutate = vi.fn();
const stopStartedBy = vi.fn(async (_tab: { subChatId: string }) => undefined);
let sendStopPending = false;
let capturedOnSuccess: ((result: { success: boolean; reason?: string }) => void) | undefined;
let capturedOnError: ((error: { message: string }) => void) | undefined;

const { toastError, toastInfo } = vi.hoisted(() => ({ toastError: vi.fn(), toastInfo: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: toastError, info: toastInfo } }));

vi.mock('../../../lib/trpc', () => ({
  trpcClient: {
    subAgents: { stopStartedBy: { mutate: (tab: { subChatId: string }) => stopStartedBy(tab) } },
  },
  trpc: {
    socket: {
      sendStop: {
        useMutation: (opts?: {
          onSuccess?: (result: { success: boolean; reason?: string }) => void;
          onError?: (error: { message: string }) => void;
        }) => {
          capturedOnSuccess = opts?.onSuccess;
          capturedOnError = opts?.onError;
          return { mutate: sendStopMutate, isPending: sendStopPending };
        },
      },
    },
  },
}));

// The three end-of-run rows each own a tRPC/query surface of their own; this suite is about WHICH
// row renders, so they stand in as markers.
vi.mock('../main/active-chat/components', () => ({
  TaskAcceptBar: () => <div data-testid="accept-bar" />,
  TaskControls: () => <div data-testid="task-controls" />,
}));
vi.mock('../InterruptedRunControls', () => ({
  InterruptedRunControls: () => <div data-testid="interrupted-controls" />,
}));

let store: ReturnType<typeof createStore>;
const Wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={store}>
    <TooltipProvider>{children}</TooltipProvider>
  </Provider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: Wrapper });

type RowOpts = { chatId?: string | null; flowSurfaceOwnsStop?: boolean; isTurnActive?: boolean };
const rows = (opts?: RowOpts) => (
  <RunStatusRows
    subChatId="sc1"
    pinnedTaskId={null}
    chatId={opts?.chatId === undefined ? 'c1' : opts.chatId}
    isTurnActive={opts?.isTurnActive ?? false}
    flowSurfaceOwnsStop={opts?.flowSurfaceOwnsStop ?? false}
  />
);
const renderRows = (opts?: RowOpts) => render(rows(opts));

const item = (label: string, id = label, extra: Partial<WakeHoldItem> = {}): WakeHoldItem => ({
  id,
  label,
  description: `${label} work`,
  stoppable: label !== 'Scheduled wake',
  ...extra,
});
const holdItems = (...waitingOn: WakeHoldItem[]) =>
  store.set(wakeHeldAtomFamily('sc1'), { waitingOn });
const hold = (...labels: string[]) => holdItems(...labels.map((label, i) => item(label, `t${i}`)));
const MIN = 60_000;
const agent = (id: string, extra: Partial<AgentActivity> = {}): AgentActivity => ({
  id,
  depth: 0,
  kind: 'agent',
  status: 'running',
  title: id,
  startedAt: Date.now() - 2 * MIN,
  lastActivityAt: Date.now(),
  tool: null,
  ...extra,
});
const setAgents = (...agents: AgentActivity[]) => store.set(agentActivityAtomFamily('sc1'), agents);
const STOP = 'Stop everything running in this chat';

describe('RunStatusRows', () => {
  beforeEach(() => {
    store = createStore();
    store.set(agentChatIndexAtom, new Map([['sc1', 'c1']]));
    sendStopPending = false;
    capturedOnSuccess = undefined;
    capturedOnError = undefined;
    sendStopMutate.mockReset();
    toastError.mockReset();
    toastInfo.mockReset();
  });
  afterEach(cleanup);

  it('renders the three end-of-run rows when no wake hold is held', () => {
    renderRows();

    expect(screen.getByTestId('accept-bar')).toBeInTheDocument();
    expect(screen.getByTestId('task-controls')).toBeInTheDocument();
    expect(screen.getByTestId('interrupted-controls')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agents tab/ })).not.toBeInTheDocument();
  });

  it('replaces every end-of-run row with the wait while held', () => {
    holdItems(item('Monitor', 'm1', { description: 'Watch the deploy' }));
    renderRows();

    expect(screen.getByText('Watch the deploy')).toBeInTheDocument();
    // Accepting or retrying a run that is about to write more would act on a half-finished state.
    expect(screen.queryByTestId('accept-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-controls')).not.toBeInTheDocument();
    expect(screen.queryByTestId('interrupted-controls')).not.toBeInTheDocument();
  });

  // A Monitor relaying events wakes the session every few seconds; hiding the row per burst made it
  // blink, and a row that vanishes while the agent speaks reads as "the work ended".
  it('stays on screen through a wake burst, handing its Stop to the composer', () => {
    hold('Command', 'Command');
    const { rerender } = renderRows({ isTurnActive: true });

    expect(screen.getByText('2 tasks still running')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: STOP })).toBeNull();
    expect(screen.queryByTestId('accept-bar')).not.toBeInTheDocument();

    rerender(rows());
    expect(screen.getByRole('button', { name: STOP })).toBeInTheDocument();
  });

  it('says what one agent is doing now, in its own words', () => {
    hold('Agent');
    setAgents(
      agent('t0', {
        title: 'Fix the flaky login test',
        tool: { name: 'Bash', input: { description: 'Run the auth tests' }, since: Date.now() },
      }),
    );
    renderRows();

    expect(screen.getByText('Fix the flaky login test')).toBeInTheDocument();
    expect(screen.getByText('— Run the auth tests · 2m')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open this agent in the Agents tab' }));
    expect(store.get(chatPanelsAtomFamily('c1'))).toMatchObject({
      tab: 'agents',
      opened: { agents: { subChatId: 'sc1', id: 't0' } },
    });
  });

  it('counts the whole chat’s live work per tab, before Stop, and names the one that went quiet', () => {
    holdItems(item('Command', 'done'), item('Agent', 'a1'), item('Agent', 'a2'));
    setAgents(
      agent('done', { kind: 'command', status: 'done', endedAt: Date.now() }),
      agent('a1', { title: 'Draft the migration', lastActivityAt: Date.now() - 12 * MIN }),
      agent('a2'),
      agent('n1', { kind: 'command', title: 'Re-ship', toolCallId: 'tc-n1' }),
    );
    // The other pane of a split chat runs a workflow: the line counts it as its tab does.
    store.set(
      agentChatIndexAtom,
      new Map([
        ['sc1', 'c1'],
        ['sc2', 'c1'],
      ]),
    );
    store.set(agentActivityAtomFamily('sc2'), [agent('wf', { kind: 'workflow' })]);
    renderRows();

    expect(screen.getByText('Quiet for 12m: “Draft the migration”')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Show 2 agents in the Agents tab',
      'Show 1 workflow in the Workflows tab',
      'Show this command in the chat',
      STOP,
    ]);
    // A narrow row hides the words a button holds in its span, never its count.
    const agents = screen.getByRole('button', { name: 'Show 2 agents in the Agents tab' });
    expect(agents).toHaveTextContent('2agents');
    expect(agents.querySelector(':scope > span')).toHaveTextContent(/^agents$/);
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 workflow in the Workflows tab' }));
    expect(store.get(chatPanelsAtomFamily('c1'))).toMatchObject({
      tab: 'workflows',
      opened: { workflows: null },
    });
  });

  // A follow-up adopts the hold (main retracts it), yet the Workflow it was waiting on is still live.
  it('keeps live work on screen through a turn that is not held', () => {
    setAgents(agent('w1', { kind: 'workflow', title: 'Code reduction' }));
    const { rerender } = renderRows({ isTurnActive: true });

    expect(screen.getByText('Code reduction')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: STOP })).toBeNull();
    // Not held, so the end-of-run rows stay mounted: the Resume row's lock tracks this turn.
    expect(screen.getByTestId('interrupted-controls')).toBeInTheDocument();

    // Idle and not held is a finished turn: its end-of-run rows, not a row nobody can stop.
    rerender(rows());
    expect(screen.queryByText(/^Code reduction/)).not.toBeInTheDocument();
    expect(screen.getByTestId('accept-bar')).toBeInTheDocument();
  });

  // The settling wake has not run yet: the Stop must stay, but the finished task must not be listed.
  it('keeps a held, idle row and its Stop once everything ended, without listing finished work', () => {
    hold('Command');
    setAgents(agent('t0', { kind: 'command', status: 'done', endedAt: Date.now() }));
    renderRows();

    expect(screen.getByText('Finishing up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: STOP })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agents tab/ })).toBeNull();
  });

  it('says when a check-in will next fire, with nothing to open but its Stop', () => {
    const at = new Date(2026, 11, 16, 15, 40).getTime();
    holdItems(item('Scheduled wake', 'c1', { description: 'see if CI passed', nextRunAt: at }));
    renderRows();

    const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(at);
    expect(screen.getByText(`Checks in again at ${time}`)).toBeInTheDocument();
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual([STOP]);
  });

  it('offers no way into a tab for work its record lacks, nor without a saved chat', () => {
    hold('Monitor');
    const { unmount } = renderRows();
    expect(screen.queryByRole('button', { name: /tab$/ })).toBeNull();
    unmount();

    setAgents(agent('t0'));
    renderRows({ chatId: null });
    expect(screen.queryByRole('button', { name: /tab$/ })).toBeNull();
  });

  it('offers Stop as the wait’s only exit, addressed to the chat', () => {
    hold('Monitor');
    renderRows();

    fireEvent.click(screen.getByRole('button', { name: STOP }));

    expect(sendStopMutate).toHaveBeenCalledWith({ chatId: 'c1', subChatId: 'sc1' });
    expect(stopStartedBy).toHaveBeenCalledWith({ subChatId: 'sc1' });
    expect(toastError).not.toHaveBeenCalled();
  });

  // A raw stop in a flow chat aborts without cancelRun and strands the run, so the flow surface
  // keeps sole ownership of the terminal verb (decision flow-run-chat-surface).
  it('withholds Stop while a flow surface owns the terminal verb', () => {
    hold('Monitor');
    renderRows({ flowSurfaceOwnsStop: true });

    expect(screen.getByText('Monitor work')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: STOP })).toBeNull();
  });

  it('withholds Stop when there is no chat id to address it to', () => {
    hold('Monitor');
    renderRows({ chatId: null });

    expect(screen.queryByRole('button', { name: STOP })).toBeNull();
  });

  it('reports a refused stop, which sendStop returns in its payload rather than throwing', () => {
    hold('Monitor');
    renderRows();

    capturedOnSuccess?.({ success: false, reason: 'Socket not connected' });

    expect(toastError).toHaveBeenCalledWith('Couldn’t stop it', {
      description: 'Socket not connected',
    });
  });

  it('reports a failed stop', () => {
    hold('Monitor');
    renderRows();

    capturedOnError?.({ message: 'boom' });

    expect(toastError).toHaveBeenCalledWith('Couldn’t stop it', { description: 'boom' });
  });

  it('disables Stop while the stop is in flight so a second click cannot re-fire it', () => {
    sendStopPending = true;
    hold('Monitor');
    renderRows();

    expect(screen.getByRole('button', { name: STOP })).toBeDisabled();
    expect(screen.getByText('Stopping…')).toBeInTheDocument();
  });
});
