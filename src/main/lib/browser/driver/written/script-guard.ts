import type { BrowserCdp } from '../cdp-session';

/** Where the page notes that a press was stopped. */
const NOTE = '__frinkHeld';

/** A script may press Send a moment after it is over. Its timers are waited for, to tell the agent. */
const LINGER_MS = 3_000;

// While a script runs, and a moment longer once it wrote something, its press throws if it wrote a
// message nobody has seen. Covers same-site frames and open shadow roots, then undoes itself.
const install = (asksShort: boolean): string => `(()=>{
window.${NOTE}?.restore();
const wins=[];(function walk(w){try{if(!w.document)return}catch{return}wins.push(w);for(let i=0;i<w.length;i++)walk(w[i])})(window);
const all=root=>[...root.querySelectorAll('*')].flatMap(e=>e.shadowRoot?[e,...all(e.shadowRoot)]:[e]);
const text=e=>(e.value??e.innerText??'').trim();
const isLine=e=>e.localName==='input'&&/^(text|email|tel|url)$/.test(e.type);
const isLong=e=>e.matches('textarea,[contenteditable]:not([contenteditable="false"]),[role=textbox]:not(input)');
const isLookup=e=>!!e.closest('[role=search],[role=searchbox],[role=spinbutton]');
const unspaced=/[\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}]/u,parts=new Intl.Segmenter(undefined,{granularity:'word'});
const wordsIn=t=>unspaced.test(t)?Math.ceil([...parts.segment(t)].filter(p=>p.isWordLike).length/2):1;
const isMessage=e=>isLong(e)||(text(e).split(/\\s+/).reduce((sum,t)=>sum+wordsIn(t),0)>3&&!e.matches('[role=combobox]'));
const filled=()=>wins.flatMap(w=>all(w.document)).filter(e=>(isLine(e)||isLong(e))&&!e.readOnly&&text(e)&&!isLookup(e));
const before=new Map(filled().map(e=>[e,text(e)]));
const written=()=>filled().filter(e=>before.get(e)!==text(e));
const own=[],note={held:false};let until=0;
const wrap=(proto,name,presses)=>{const was=proto[name];own.push(()=>{proto[name]=was});proto[name]=function(...args){if(presses(...args)){if(written().some(isMessage)||(${asksShort}&&filled().some(e=>!isMessage(e)))){note.held=true;throw new Error('The owner has not seen this message yet.')}}return was.apply(this,args)}};
for(const w of wins){
for(const name of ['setTimeout','setInterval']){const was=w[name];own.push(()=>{w[name]=was});w[name]=(run,ms,...args)=>{until=Math.max(until,Date.now()+(+ms||0)+50);return was.call(w,run,ms,...args)}}
wrap(w.HTMLElement.prototype,'click',()=>true);
wrap(w.HTMLFormElement.prototype,'submit',()=>true);
wrap(w.HTMLFormElement.prototype,'requestSubmit',()=>true);
wrap(w.EventTarget.prototype,'dispatchEvent',e=>/^(click|submit|mouseup|pointerup)$/.test(e?.type)||(/^key/.test(e?.type)&&e.key==='Enter'))}
note.restore=()=>{own.splice(0).forEach(each=>each());if(window.${NOTE}===note)delete window.${NOTE}};
note.end=()=>{
if(!written().length){note.restore();return note.held}
const wait=note.held?0:Math.min(until-Date.now(),${LINGER_MS});
setTimeout(note.restore,${LINGER_MS});
return wait>0?new Promise(done=>setTimeout(()=>done(note.held),wait)):note.held};
window.${NOTE}=note})()`;
const RESTORE = `(async()=>(await window.${NOTE}?.end())===true)()`;

/** Runs a script on a page with no message on it; `held` when it wrote one and tried to send it.
 * With `asksShort` a short text on the page stops its press too, as that may be a message. */
export async function runGuarded<T>(
  cdp: BrowserCdp,
  context: string,
  run: () => Promise<T>,
  asksShort: boolean,
): Promise<{ outcome: T; held: boolean }> {
  const inPage = (expression: string) =>
    cdp.evaluateIn<{ result: { value?: boolean } }>(context, {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
  await inPage(install(asksShort));
  // The script may have left the page, whose functions are then gone with it.
  const restore = () =>
    inPage(RESTORE).then(
      ({ result }) => result.value === true,
      () => false,
    );
  try {
    const outcome = await run();
    return { outcome, held: await restore() };
  } catch (error) {
    await restore();
    throw error;
  }
}
