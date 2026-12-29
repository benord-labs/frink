import { isLoopbackHost } from '../browser/origin';

/** Every way the app at `origin` may write its own address; a local one has three. */
function ownOrigins(origin: string): string[] {
  const { protocol, hostname, port } = new URL(origin);
  if (!isLoopbackHost(hostname)) return [origin];
  const local = ['localhost', '127.0.0.1', '[::1]'];
  return [origin, ...local.map((host) => new URL(`${protocol}//${host}:${port}`).origin)];
}

/** Run in the app's page before its own code: a form that names the app by its full address goes to
 * `served`, where the phone serves it. Stopped later on, it would lose what was typed. */
export const keepFormsInside = (app: string, served: string) => `(() => {
  const own = ${JSON.stringify(ownOrigins(app))};
  const keep = (element, name) => {
    const to = element?.getAttribute(name);
    if (!to) return;
    // Reads any address, also one that is wrong, and on iOS 16 too.
    const link = document.createElement('a');
    link.href = to;
    if (own.includes(link.origin))
      element.setAttribute(name, ${JSON.stringify(served)} + link.pathname + link.search + link.hash);
  };
  addEventListener('submit', ({ target, submitter }) => {
    keep(target, 'action');
    keep(submitter, 'formaction');
  }, true);
  const { submit } = HTMLFormElement.prototype;
  HTMLFormElement.prototype.submit = function () {
    keep(this, 'action');
    submit.call(this);
  };
})();true`;
