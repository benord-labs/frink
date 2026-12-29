import { lastReachedLine } from '../../lib/status';

export type ComputerStatus = {
  label: string;
  detail?: string;
  /** The charge left, once it is low enough to show beside the computer's name. */
  lowBattery?: number;
  tone: 'live' | 'attention' | 'quiet';
};

const LOW_BATTERY_PERCENT = 20;

/**
 * The connection in words. Status 0 means no answer at all (network); any other error means the
 * computer answered but failed. Labels differ from the ResourceStatus banner so they don't repeat.
 */
export function computerStatus(overview: {
  data?: { executionReady: boolean; batteryPercent?: number };
  error?: string;
  errorStatus?: number;
  reachedAt?: number;
}): ComputerStatus {
  if (overview.error && overview.errorStatus === 0)
    return {
      label: 'Offline',
      detail: overview.reachedAt
        ? lastReachedLine(overview.reachedAt)
        : 'Keep Frink open and your computer awake and online.',
      tone: 'quiet',
    };
  if (overview.error)
    return {
      label: 'Having trouble',
      detail: 'Frink on your computer had a problem. Try again in a moment.',
      tone: 'attention',
    };
  if (!overview.data) return { label: 'Checking…', tone: 'quiet' };
  if (!overview.data.executionReady)
    return { label: 'Frink isn’t open on your computer', tone: 'attention' };
  return batteryStatus(overview.data.batteryPercent);
}

/** A connected computer; it sends its charge only while running on battery. */
function batteryStatus(percent: number | undefined): ComputerStatus {
  if (percent === undefined) return { label: 'Connected', tone: 'live' };
  if (percent > LOW_BATTERY_PERCENT)
    return { label: 'Connected', detail: `On battery, ${percent}%.`, tone: 'live' };
  return {
    label: `Battery low, ${percent}%`,
    detail: 'Plug it in, or you’ll lose touch with it.',
    tone: 'attention',
    lowBattery: percent,
  };
}

/** The shown computer's row subtitle: its state, then what to do about it when there is something. */
export function statusLine(status: ComputerStatus): string {
  return status.detail ? `${status.label}. ${status.detail}` : status.label;
}

const REVOKE_HINT =
  'To fully remove access, also remove this iPhone under Paired phones in Frink on that computer → Settings → Mobile.';

/** The confirm before forgetting a computer, naming it, with how to revoke its access too. */
export function forgetPrompt(name: string) {
  return {
    title: `Forget ${name}?`,
    message: `This iPhone stops showing ${name} until you pair it again. ${REVOKE_HINT}`,
  };
}

type CodeSource = { branch?: string; commit?: string; checkout?: string };

/** Checkout · branch · commit the running JavaScript came from, when the build recorded it. */
export function sourceLine(source: CodeSource | undefined): string | null {
  if (!source?.commit) return null;
  return [source.checkout, source.branch, source.commit].filter(Boolean).join(' · ');
}

export type NotificationsNote = { text: string; tone: 'muted' | 'danger'; openSettings: boolean };

/** The one line under the Notifications card: what alerts carry, or the single thing to fix. */
export function notificationsNote(state: {
  denied: boolean;
  refused: boolean;
  error: string | null;
}): NotificationsNote {
  if (state.error) return { text: state.error, tone: 'danger', openSettings: false };
  if (state.denied)
    return {
      text: 'Alerts are off for Frink in iPhone Settings. Allow them there, then turn Alerts on.',
      tone: 'muted',
      openSettings: true,
    };
  if (state.refused)
    return {
      text: 'Live Activities are off for Frink in iPhone Settings. Allow them there to see Frink on your Lock Screen.',
      tone: 'muted',
      openSettings: true,
    };
  return {
    text: 'Tells you when a chat needs you or finishes. Your prompts and code stay on your computer.',
    tone: 'muted',
    openSettings: false,
  };
}
