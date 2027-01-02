import { z } from 'zod';
import type { NoticedPage, NoticedSwitch, Place, Stretch } from '../../../shared/types/noticed';
import { whatWasGoingOn } from '../../lib/noticed/activities';
import { openNoticing } from '../../lib/noticed/open';
import { gapsIn, lookUp } from '../../lib/noticed/timeline';
import type { SignActions } from './menu';
import { createSign, type MenuBar } from './sign';

/** Frink itself, installed and run from source: its windows show what was seen elsewhere. */
const OWN_APPS = ['dev.frink', 'dev.frink.app', 'com.github.Electron'];

const rulesSchema = z.object({
  apps: z.array(z.string()),
  sites: z.array(z.string()),
  /** What the owner knows a blocked app as. */
  names: z.record(z.string(), z.string()),
});
export type Rules = z.infer<typeof rulesSchema>;

/** Working the day out blocks all of Frink for as long as it takes: this many times as long is left
 * between two times, so that it is two percent at most, however long the day gets. */
const SHARE = 50;
/** As fast as someone can follow a page that changes beside what they do. */
const LEAST_WAIT_MS = 2_000;

export type NoticingParts = {
  /** What the owner said never to read, kept between starts, unlike what was seen. Rules that can't
   * be read are no rules it may guess at, so it can't be turned on then. */
  rules: { read: () => string | undefined; save: (rules: Rules) => void };
  menuBar: MenuBar;
  showPage: () => void;
  /** To the makers of Frink, so never with what was seen or refused in it. */
  report: (error: Error) => void;
  open?: typeof openNoticing;
};

const DAMAGED = "The list of what it may never read is damaged, so it can't be turned on.";

type Opened = NonNullable<Awaited<ReturnType<typeof openNoticing>>>;

export function createNoticing(parts: NoticingParts) {
  const { rules, menuBar, showPage, report, open = openNoticing } = parts;
  const listeners = new Set<() => void>();
  let opening: Promise<Opened | null> | null = null;
  let failed: string | undefined;
  let soon: NodeJS.Timeout | undefined;
  let toldAt = -Infinity;
  /** How long the last page took to work out. */
  let tookMs = 0;

  function readRules(): Rules {
    const saved = rules.read();
    if (saved === undefined) return { apps: [], sites: [], names: {} };
    try {
      return rulesSchema.parse(JSON.parse(saved));
    } catch {
      throw new Error(DAMAGED);
    }
  }

  function tellAll(): void {
    clearTimeout(soon);
    soon = undefined;
    toldAt = performance.now();
    for (const tell of listeners) tell();
  }

  /** What is new can wait a little, as an open page works the whole day out again for it. */
  function tellSoon(): void {
    const wait = Math.max(LEAST_WAIT_MS, tookMs * SHARE);
    soon ??= setTimeout(tellAll, Math.max(toldAt + wait - performance.now(), 0)).unref();
  }

  /** Opened once, when it is first asked about; it stays off until the owner turns it on. */
  function opened(): Promise<Opened | null> {
    opening ??= open({
      ownApps: OWN_APPS,
      readBlocked: readRules,
      saveBlocked: (blocked) => rules.save({ ...readRules(), ...blocked }),
      onState: (state) => {
        showSign(state);
        tellAll();
      },
      onSeen: tellSoon,
      onGone: tellAll,
    });
    return opening;
  }

  async function need(): Promise<Opened> {
    const noticing = await opened();
    if (!noticing) throw new Error('This Frink has nothing to notice with.');
    return noticing;
  }

  /** What the owner asks for next replaces what went wrong before. */
  function act(): Promise<Opened> {
    if (failed) {
      failed = undefined;
      tellAll();
    }
    return need();
  }

  async function turnOn(): Promise<void> {
    const noticing = await act();
    try {
      readRules();
    } catch (error) {
      // Without the cause: that quotes the list.
      report(new Error(DAMAGED));
      throw error;
    }
    noticing.turnOn();
  }
  const turnOff = async (): Promise<void> => (await act()).turnOff();
  const pause = async (length: number | null): Promise<void> => (await act()).pause(length);

  /** Null: everything. */
  async function forget(length: number | null): Promise<void> {
    const noticing = await act();
    if (length === null) noticing.forgetAll();
    else noticing.forgetLast(length);
  }

  /** A menu can't say that something failed, so the page opens and says why. */
  const orShow = (done: Promise<void>): void =>
    void done.catch((error) => {
      failed = error instanceof Error ? error.message : String(error);
      tellAll();
      showPage();
    });

  const signActions: SignActions = {
    open: showPage,
    turnOn: () => orShow(turnOn()),
    turnOff: () => orShow(turnOff()),
    pause: (length) => orShow(pause(length)),
    forget: (length) => orShow(forget(length)),
  };
  const showSign = createSign(menuBar, signActions);

  return {
    turnOn,
    turnOff,
    pause,
    forget,

    /** Never reads this app again, or only this site of it, and forgets what was seen there. */
    async never({ app, name, site }: Place): Promise<void> {
      const noticing = await act();
      if (site) return noticing.block({ sites: [site] });
      const known = readRules();
      rules.save({ ...known, names: { ...known.names, [app]: name } });
      noticing.block({ apps: [app] });
    },

    async allow(rule: { app: string } | { site: string }): Promise<void> {
      const noticing = await act();
      noticing.allow('app' in rule ? { apps: [rule.app] } : { sites: [rule.site] });
    },

    async readPage(): Promise<NoticedPage> {
      const noticing = await need();
      const began = performance.now();
      const [seen, now, { apps, sites, names }] = [noticing.seen(), noticing.now(), readRules()];
      const activities = whatWasGoingOn(seen, now);
      tookMs = performance.now() - began;
      return {
        now,
        activities,
        gaps: gapsIn(seen, now),
        blocked: { apps: apps.map((id) => ({ id, name: names[id] ?? id })), sites },
      };
    },

    async find(query: string): Promise<Stretch[]> {
      const noticing = await need();
      return lookUp(noticing.seen(), noticing.now(), query);
    },

    /** Tells how the switch stands, at once, when that changes and when something was seen. */
    watchSwitch(emit: (value: NoticedSwitch) => void): () => void {
      const tell = async (): Promise<void> => {
        const noticing = await opened();
        if (!listeners.has(tellNow)) return;
        emit(noticing && { state: noticing.state(), madeUpSpeed: noticing.madeUpSpeed, failed });
      };
      const tellNow = (): void => void tell();
      listeners.add(tellNow);
      tellNow();
      return () => void listeners.delete(tellNow);
    },
  };
}
