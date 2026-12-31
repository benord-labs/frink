import type { BrowserCdp } from '../cdp-session';

/** Where the page notes that a press was stopped. */
const NOTE = '__frinkHeld';

/** How long a script's own timers are waited for, to tell the agent what became of them. */
const LINGER_MS = 3_000;

type Rules = {
  /** A short text on the page stops a press too, as that may be a message. */
  asksShort: boolean;
  /** The owner said yes to the message on the page: a press goes while all is as they saw it. */
  isApproved: boolean;
};
type Note = { held: boolean; used: boolean };

// While a script runs its press throws if it wrote a message nobody has seen. What it leaves to a timer
// is watched when that runs, however late. Covers same-site frames and open shadow roots.
const install = ({ asksShort, isApproved }: Rules): string => `(()=>{
window.${NOTE}?.disarm();
const wins=[];(function walk(w){try{if(!w.document)return}catch{return}wins.push(w);for(let i=0;i<w.length;i++)walk(w[i])})(window);
const later=window.setTimeout.bind(window);
const all=root=>[...root.querySelectorAll('*')].flatMap(e=>e.shadowRoot?[e,...all(e.shadowRoot)]:[e]);
const text=e=>(e.value??e.innerText??'').trim();
const isLine=e=>e.localName==='input'&&/^(text|email|tel|url)$/.test(e.type);
const isLong=e=>e.matches('textarea,[contenteditable]:not([contenteditable="false"]),[role=textbox]:not(input)');
const isLookup=e=>!!e.closest('[role=search],[role=searchbox],[role=spinbutton]');
const unspaced=/[\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}]/u,parts=new Intl.Segmenter(undefined,{granularity:'word'});
const wordsIn=t=>unspaced.test(t)?Math.ceil([...parts.segment(t)].filter(p=>p.isWordLike).length/2):1;
const isMessage=e=>isLong(e)||(text(e).split(/\\s+/).reduce((sum,t)=>sum+wordsIn(t),0)>3&&!e.matches('[role=combobox]'));
const filled=()=>wins.flatMap(w=>all(w.document)).filter(e=>(isLine(e)||isLong(e))&&!e.readOnly&&text(e)&&!isLookup(e));
const before=new Map(filled().map(e=>[e,text(e)])),place=location.href;
const written=()=>filled().filter(e=>before.get(e)!==text(e));
const isChanged=()=>location.href!==place||written().length>0||[...before].some(([e,was])=>text(e)!==was);
const note={held:false,used:false};let until=0,isOver=false;
const isUnseen=()=>written().some(isMessage)||(${asksShort}&&filled().some(e=>!isMessage(e)));
const isPastYes=()=>isOver?filled().length>0:note.used?written().length>0:isChanged();
const check=()=>{
if(${isApproved}?isPastYes():isUnseen()){note.held=true;throw new Error('The owner has not seen this message yet.')}
note.used=${isApproved}};
const swaps=[];
const arm=()=>{if(window.${NOTE})return false;for(const s of swaps){s.was=s.on[s.name];s.on[s.name]=s.make(s.was)}window.${NOTE}=note;return true};
note.disarm=()=>{if(window.${NOTE}!==note)return;for(const s of swaps)s.on[s.name]=s.was;delete window.${NOTE}};
const watched=run=>typeof run!=='function'?run:function(...args){const mine=arm();try{return run.apply(this,args)}finally{if(mine)later(note.disarm)}};
const press=(on,name,presses)=>swaps.push({on,name,make:was=>function(...args){if(presses(...args))check();return was.apply(this,args)}});
for(const w of wins){
for(const name of ['setTimeout','setInterval','requestAnimationFrame','requestIdleCallback'])if(w[name])swaps.push({on:w,name,make:was=>(run,...args)=>{until=Math.max(until,Date.now()+(+args[0]||0)+50);return was.call(w,watched(run),...args)}});
press(w.HTMLElement.prototype,'click',()=>true);
press(w.HTMLFormElement.prototype,'submit',()=>true);
press(w.HTMLFormElement.prototype,'requestSubmit',()=>true);
press(w.EventTarget.prototype,'dispatchEvent',e=>/^(click|submit|mouseup|pointerup)$/.test(e?.type)||(/^key/.test(e?.type)&&e.key==='Enter'))}
note.end=()=>{
const answer=()=>{isOver=true;return{held:note.held,used:note.used}};
const isWaiting=until>Date.now(),wrote=written().length>0;
if(!wrote&&!(${isApproved}&&isWaiting)){note.disarm();return answer()}
later(note.disarm,${LINGER_MS});
const wait=note.held||note.used?0:Math.min(until-Date.now(),${LINGER_MS});
return wait>0?new Promise(done=>later(()=>done(answer()),wait)):answer()};
arm()})()`;
const END = `(async()=>(await window.${NOTE}?.end())??null)()`;

/** Ends the watch on the last script, which would stop the page's own answer to a real press. */
export async function liftGuard(cdp: BrowserCdp): Promise<void> {
  await cdp.send('Runtime.evaluate', { expression: `window.${NOTE}?.disarm()` });
}

type Guard = Rules & {
  /** The script pressed, or may have: the page is gone or did not answer. */
  onUsed: () => void;
};

/** Runs a script beside no message, or beside one the owner said yes to; `held` when it tried to
 * send another. */
export async function runGuarded<T>(
  cdp: BrowserCdp,
  context: string,
  run: () => Promise<T>,
  { onUsed, ...rules }: Guard,
): Promise<{ outcome: T; held: boolean }> {
  const inPage = (expression: string) =>
    cdp.evaluateIn<{ result: { value?: Note | null } }>(context, {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
  await inPage(install(rules));
  // The script may have left the page, whose functions are then gone with it.
  const end = async (): Promise<boolean> => {
    const note = await inPage(END).then(
      ({ result }) => result.value,
      () => null,
    );
    if (rules.isApproved && (note?.used ?? true)) onUsed();
    return note?.held ?? false;
  };
  try {
    const outcome = await run();
    return { outcome, held: await end() };
  } catch (error) {
    await end();
    throw error;
  }
}
