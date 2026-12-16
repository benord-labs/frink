#!/usr/bin/env node
/**
 * Drive one interaction at a time in the QA rig and report what it cost: the worst frame (Long
 * Animation Frame, with its script and style/layout split), input latency, and the longest renderer
 * and Electron main-process tasks with wall beside thread CPU time.
 *
 *   bash scripts/qa/build.sh && QA_VOLUME=1 FRINK_QA_PORT=40020 bash scripts/qa/seed.sh
 *   QA_FOREGROUND=1 FRINK_QA_PORT=40020 bash scripts/qa/boot.sh &
 *   FRINK_QA_PORT=40020 node scripts/perf/interactions.mjs [--scenario typing] [--runs 2]
 *     [--memory 20] [--out <dir>] [--keep-traces]
 *
 * Run it with node (Playwright does not attach under bun) on a quiet machine. Usage notes and what
 * each scenario does: scripts/qa/README.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { assertRendererKind } from '../qa/bench/cdp.mjs';
import {
  ACTION_MARK,
  buildResult,
  formatTable,
  frameTiming,
  heapTrend,
  invalidRun,
  parseArgs,
  restylesSinceAction,
  scenarioNames,
  sinceAction,
} from './interaction-report.mjs';
import { formatRestyles, summarizeRestyles } from './restyles.mjs';
import {
  INVALIDATION_CATEGORY,
  TRACE_CATEGORIES,
  attributeTrace,
  formatReport,
  loadWarning,
} from './perf-trace.mjs';

const STREAM_REQUEST = 'Stream a long answer for the perf run.';
const SEEDED_CHAT = 'qa-fixture-chat-seeded';
const MULTI_MB_CHAT = 'qa-fixture-chat-long';
const LONG_CHAT = 'qa-volume-chat-long';
const VOLUME_CHAT = (i) => `qa-volume-chat-${i}`;
const RECENT_CHAT = VOLUME_CHAT(344);

const OBSERVERS = `(() => {
  for (const o of window.__perfObservers ?? []) o.disconnect();
  const perf = (window.__perf = { events: [], frames: [], keys: [] });
  const events = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.interactionId) perf.events.push({ name: e.name, duration: e.duration,
      inputDelay: e.processingStart - e.startTime, processing: e.processingEnd - e.processingStart,
      presentation: e.startTime + e.duration - e.processingEnd });
  });
  events.observe({ type: 'event', durationThreshold: 16 });
  const frameTiming = ${frameTiming.toString()};
  const frames = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) perf.frames.push(frameTiming(e));
  });
  frames.observe({ type: 'long-animation-frame' });
  window.__perfObservers = [events, frames];
  // Event Timing drops anything under 16ms, so each key's latency to the next frame is timed here.
  if (!window.__perfKeys) {
    window.__perfKeys = true;
    // A window hidden mid-trace draws no frames, and may be visible again when the trace ends.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') window.__perf.hidden = true;
    });
    document.addEventListener('keydown', (e) => {
      const start = e.timeStamp;
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => window.__perf.keys.push({ name: 'key', duration: performance.now() - start });
        channel.port2.postMessage(0);
      });
    }, true);
  }
})()`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function attach(port) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((p) => p.url().startsWith('file:'));
  if (!page) throw new Error(`no Frink window on :${port}; boot the rig with scripts/qa/boot.sh`);
  assertRendererKind(page.url(), 'bundle');
  return {
    browser,
    page,
    session: await page.context().newCDPSession(page),
  };
}

function createDriver({ page, session }) {
  // A page-target trace still carries CrBrowserMain, with more renderer detail than a browser one.
  const tracer = session;
  const composer = () => page.locator('[data-chat-input="true"]');
  const button = (label) => page.locator(`[aria-label^="${label}"]`).first();
  // Chats cached behind the open one stay mounted, hidden; only a visible Stop is this run's stream.
  const streams = () => page.locator('[aria-label^="Stop"]:visible').count();
  const visible = () => page.evaluate(() => document.visibilityState === 'visible');

  async function openAt(chatId) {
    const url = new URL(page.url());
    url.searchParams.set('chat', chatId);
    await page.goto(url.href);
    // Chats stay cached behind the open one, hidden; only the visible container is this chat.
    await page.locator('[data-chat-container]:visible').first().waitFor({ timeout: 60_000 });
    const collapsed = page.locator('[data-item-type="codebase"][aria-expanded="false"]');
    for (let i = 0; i < 5 && (await collapsed.count()) > 0; i += 1) await collapsed.first().click();
    await sleep(3_000);
  }

  async function send(index = 0) {
    const box = composer().nth(index);
    await box.click();
    await page.keyboard.insertText(STREAM_REQUEST);
    // A CDP Enter key never reaches the editor's React onKeyDown; a bubbling synthetic keydown does.
    await box.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
  }

  async function waitForStreams(count) {
    for (let waited = 0; waited < 30_000; waited += 500) {
      if ((await streams()) >= count) return;
      await sleep(500);
    }
    throw new Error(
      `expected ${count} streaming chat(s), saw ${await streams()} — is the rig on the fake claude?`,
    );
  }

  /** Click the chat's sidebar row; a row scrolled out of the virtual list is found by searching. */
  async function switchTo(chatId, searchName) {
    const row = page.locator(`#sidebar-item-${chatId} button`).first();
    if (searchName && (await row.count()) === 0)
      await page.getByPlaceholder('Search...').first().fill(searchName);
    await row.scrollIntoViewIfNeeded({ timeout: 5_000 });
    await page.evaluate(() => {
      window.__switch = {
        from: [...document.querySelectorAll('[data-chat-container]')].find((el) =>
          el.checkVisibility(),
        ),
      };
      document.addEventListener('pointerdown', () => (window.__switch.start = performance.now()), {
        capture: true,
        once: true,
      });
    });
    await row.click();
    // Timed in the page from the press: the old chat's container stays visible, with messages,
    // until the new one replaces it, so waiting for "any visible transcript" passes at once.
    return page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const deadline = performance.now() + 30_000;
          const isNewTranscript = (el) =>
            el !== window.__switch.from &&
            el.checkVisibility() &&
            el.querySelector('[data-message-id]');
          const check = () => {
            if ([...document.querySelectorAll('[data-chat-container]')].some(isNewTranscript))
              return requestAnimationFrame(() =>
                resolve(Math.round(performance.now() - window.__switch.start)),
              );
            if (performance.now() > deadline)
              return reject(new Error('the new chat never painted a transcript'));
            requestAnimationFrame(check);
          };
          check();
        }),
    );
  }

  async function wheel(chatId) {
    await openAt(chatId);
    return async () => {
      const box = await page.locator('[data-chat-container]').first().boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 40; i += 1) {
        await page.mouse.wheel(0, -600);
        await sleep(50);
      }
    };
  }

  async function trace(categories, act) {
    const events = [];
    const collect = ({ value }) => events.push(...value);
    tracer.on('Tracing.dataCollected', collect);
    const complete = new Promise((resolve) => tracer.once('Tracing.tracingComplete', resolve));
    await tracer.send('Tracing.start', { categories, transferMode: 'ReportEvents' });
    let extra;
    // Everything after Tracing.start sits in the try: a throw that skipped Tracing.end would leave
    // tracing on, and every later scenario's Tracing.start would then fail.
    try {
      // Let the trace's own start-up tasks finish, then start counting frames and tasks.
      await sleep(1_500);
      await page.evaluate(
        (mark) =>
          Object.assign(window.__perf, { events: [], frames: [], keys: [], hidden: false }) &&
          console.timeStamp(mark),
        ACTION_MARK,
      );
      extra = await act();
    } finally {
      await tracer.send('Tracing.end');
      await complete;
      tracer.off('Tracing.dataCollected', collect);
    }
    return { events, extra };
  }

  return {
    page,
    session,
    button,
    composer,
    streams,
    visible,
    openAt,
    send,
    waitForStreams,
    switchTo,
    wheel,
    trace,
  };
}

/** Click a button by its label and let the view it opens settle. Buttons, not hotkeys: a shortcut that does nothing would read as clean. */
async function openView(d, chatId, label, settleMs, { closeLabel } = {}) {
  await d.openAt(chatId);
  // A toggle the warm-up run left open must be measured opening again, not closing.
  if (closeLabel && (await d.button(closeLabel).count()) > 0) {
    await d.button(closeLabel).click();
    await sleep(1_000);
  }
  const button = d.button(label);
  await button.waitFor({ timeout: 10_000 });
  return { act: () => button.click().then(() => sleep(settleMs)) };
}

/** Each scenario's `prepare` runs untraced and returns the traced action. */
const SCENARIOS = {
  typing: async (d) => {
    await d.openAt(RECENT_CHAT);
    await d.send();
    await d.waitForStreams(1);
    return {
      streams: 1,
      typed: 120,
      act: async () => {
        await d.composer().first().click();
        await d.page.keyboard.type(
          'a follow-up typed while the agent streams its long answer, '.repeat(2),
          { delay: 50 },
        );
        await d.page.keyboard.press('Meta+a');
        await d.page.keyboard.press('Backspace');
      },
    };
  },
  'chat-switch': async (d) => {
    await d.openAt(RECENT_CHAT);
    return {
      act: async () => {
        const toLong = await d.switchTo(LONG_CHAT);
        const toMultiMb = await d.switchTo(MULTI_MB_CHAT, 'Long transcript');
        return { switchMs: { '320 messages': toLong, 'multi-MB': toMultiMb } };
      },
    };
  },
  'scroll-320': async (d) => ({ act: await d.wheel(LONG_CHAT) }),
  'scroll-multi-mb': async (d) => ({ act: await d.wheel(MULTI_MB_CHAT) }),
  flows: async (d) => {
    await d.openAt(SEEDED_CHAT);
    return {
      act: async () => {
        await d.button('Flows').click();
        await d.page.getByText('Running QA flow').first().click();
        await sleep(4_000);
      },
    };
  },
  // Two of the Work Queue's 5 s polls.
  queue: async (d) => openView(d, SEEDED_CHAT, 'Work Queue', 11_000),
  diff: async (d) => openView(d, LONG_CHAT, 'View changes', 3_000),
  terminal: async (d) =>
    openView(d, SEEDED_CHAT, 'Open terminal', 4_000, { closeLabel: 'Close terminal' }),
  settings: async (d) => openView(d, SEEDED_CHAT, 'Settings', 3_000),
  // Last: it leaves four chats streaming for a minute.
  panes: async (d) => {
    await d.openAt(VOLUME_CHAT(0));
    await d.page.evaluate((chatIds) => {
      const key =
        Object.keys(localStorage).find((k) => k.endsWith(':agents:splitView:v5')) ??
        'main:agents:splitView:v5';
      localStorage.setItem(
        key,
        JSON.stringify({
          chatIds,
          ratios: chatIds.map(() => 1 / chatIds.length),
          activePaneIndex: 0,
          layout: 'horizontal',
        }),
      );
    }, [0, 1, 2, 3].map(VOLUME_CHAT));
    await d.openAt(VOLUME_CHAT(0));
    for (let pane = 0; pane < 4; pane += 1) await d.send(pane);
    await d.waitForStreams(4);
    return {
      streams: 4,
      invalidations: true,
      act: () => sleep(10_000),
      // Back to one pane, or every later scenario measures four.
      cleanup: () =>
        d.page.evaluate(() => {
          for (const key of Object.keys(localStorage))
            if (key.endsWith(':agents:splitView:v5')) localStorage.removeItem(key);
        }),
    };
  },
};

/** Trace the plan's action on a visible window; with keepTrace, save the trace and a screenshot. */
async function traceScenario(d, plan, keepTrace) {
  if (!(await d.visible()))
    throw new Error('window hidden before the trace; boot with QA_FOREGROUND=1');
  const categories = plan.invalidations
    ? `${TRACE_CATEGORIES},${INVALIDATION_CATEGORY}`
    : TRACE_CATEGORIES;
  const traced = await d.trace(categories, plan.act);
  if (keepTrace) {
    // Opens in the DevTools Performance panel.
    writeFileSync(keepTrace, JSON.stringify({ traceEvents: traced.events }));
    // Proof the action reached the screen it meant to: a shortcut that did nothing reads as clean.
    await d.page.screenshot({ path: keepTrace.replace(/\.trace\.json$/, '.png') });
  }
  return traced;
}

/** What the page saw during the trace, refused when the run cannot be trusted. */
async function observedRun(d, plan) {
  const perf = await d.page.evaluate(() => window.__perf);
  const streaming = await d.streams();
  await plan.cleanup?.();
  const hidden = perf.hidden || !(await d.visible());
  const invalid = invalidRun(plan, { hidden, keys: perf.keys.length, streaming });
  if (invalid) throw new Error(`${invalid}; result discarded`);
  return perf;
}

async function runScenario(d, name, keepTrace) {
  const plan = await SCENARIOS[name](d);
  await d.page.evaluate(OBSERVERS);
  const load = os.loadavg()[0];
  const traced = await traceScenario(d, plan, keepTrace);
  const events = sinceAction(traced.events);
  const perf = await observedRun(d, plan);
  const result = buildResult({
    name,
    load,
    cores: os.cpus().length,
    perf,
    events,
    extra: traced.extra,
  });
  result.attribution = formatReport(attributeTrace(events));
  if (plan.invalidations)
    result.restyles = formatRestyles(summarizeRestyles(restylesSinceAction(traced.events)));
  return result;
}

async function sampleHeap(session) {
  await session.send('HeapProfiler.collectGarbage');
  const { usedSize } = await session.send('Runtime.getHeapUsage');
  const { nodes, jsEventListeners } = await session.send('Memory.getDOMCounters');
  return { usedMb: Math.round(usedSize / 1e6), nodes, listeners: jsEventListeners };
}

/** Heap after forced GC at 0, N and 2N cycles of chat switches and a Settings open/close. */
async function memory(d, cycles) {
  await d.openAt(RECENT_CHAT);
  await d.session.send('HeapProfiler.enable');
  const samples = [{ cycles: 0, ...(await sampleHeap(d.session)) }];
  for (let round = 1; round <= 2; round += 1) {
    for (let i = 0; i < cycles; i += 1) {
      await d.switchTo(LONG_CHAT);
      await d.switchTo(RECENT_CHAT);
      await d.button('Settings').click();
      await sleep(500);
      await d.page.keyboard.press('Escape');
    }
    samples.push({ cycles: cycles * round, ...(await sampleHeap(d.session)) });
  }
  return { samples, trend: heapTrend(samples) };
}

/** Run one scenario `runs` times; the first runs warm caches and the last one is kept. */
async function measure(d, name, args) {
  const keepTrace = args.keepTraces && join(args.out, `${name}.trace.json`);
  let result;
  for (let run = 0; run < args.runs; run += 1)
    result = await runScenario(d, name, keepTrace).catch((error) => ({
      name,
      error: error.message,
    }));
  const { attribution = '', ...shown } = result;
  console.log(`\n## ${name}\n${JSON.stringify(shown, null, 2)}\n${attribution}`);
  return result;
}

function printSummary(results, heap) {
  const measured = results.filter((r) => !r.error);
  if (measured.length) console.log(`\n${formatTable(measured)}`);
  for (const failed of results.filter((r) => r.error))
    console.log(`\n${failed.name}: not measured — ${failed.error}`);
  if (heap) console.log(`\nHeap after GC: ${JSON.stringify(heap.samples)} → ${heap.trend}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2), process.env);
  mkdirSync(args.out, { recursive: true });
  console.log(loadWarning());
  // Before attaching, so a mistyped --scenario fails fast with the valid names.
  const names = scenarioNames(args, Object.keys(SCENARIOS));
  const attached = await attach(args.port);
  const d = createDriver(attached);
  const results = [];
  for (const name of names) results.push(await measure(d, name, args));
  const heap = args.memory ? await memory(d, args.memory) : null;
  printSummary(results, heap);
  writeFileSync(join(args.out, 'interactions.json'), JSON.stringify({ results, heap }, null, 2));
  console.log(`\nWrote ${join(args.out, 'interactions.json')}`);
  await attached.browser.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
