import { expect, it } from 'vitest';
import { mayContactWeb } from './web-content';

it.each([
  ['an image shape', 'A@{ img: "https://x.example/a.png" }'],
  ['an image in a label', `A["<img src='//x.example/a.png' />"]`],
  ['a style directive', '%%{init: {"themeCSS": "a{background:url(https://x.example)}"}}%%\nA'],
  ['a YAML escape', String.raw`A@{ img: "\x68ttps:\x2f\x2fx.example" }`],
  ['a Mermaid character code', `A["<img src='h#116;tps:#47;#47;x.example' />"]`],
  ['an HTML character code', `A["<img src='h&#116tps:&#47&#47x.example' />"]`],
  ['an address split by a directive', 'A@{ img: "h%%{wrap}%%ttps:/%%{wrap}%%/x.example" }'],
  ['an address split by an unclosed directive', 'A@{ g: "ht%%{a:x tps:/%%{a:x /x.example" }'],
  [
    'an address split by a directive with an old Mac line break',
    'A@{ g: "ht%%{a:-\r-}%%tps:/%%{a:-\r-}%%/x.example" }',
  ],
  ['an address split by a comment', 'A@{ img: "h\n%% x\nttps:/\n%% x\n/x.example" }'],
  ['an address split by a tab', 'A@{ img: "ht\ttps:/\t/x.example" }'],
  ['an address split by a written line break', String.raw`A@{ g: "ht\ntps:/\n/x.example" }`],
  ['a character code alone', 'A["&#104;ello"]'],
  ['an image source alone', 'A["src=a.png"]'],
  ['an image with no address in sight', 'A@{ img: "a.png" }'],
])('asks before drawing %s', (_name, code) => {
  expect(mayContactWeb(`flowchart TD\n${code}`)).toBe(true);
});

it('draws an ordinary diagram at once', () => {
  const code = String.raw`%% How a request flows
flowchart TD
  A --> B & C;
  C[Claim granted] --> D[Slim gateway];
  A["HTTP server\nport 80"] --> B{"a / b &amp; c"}
  style A fill:#fff,stroke: #333;`;
  expect(mayContactWeb(code)).toBe(false);
});
