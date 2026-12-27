import type { AppCommands } from '../../../../shared/types/apps';

function CommandLine({ label, command }: { label: string; command: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-foreground wrap-anywhere">
        {command}
      </dd>
    </div>
  );
}

/** What the user says yes to: every command in full, as plain text, never cut short. */
export function AppConsent({ name, commands }: { name: string; commands: AppCommands }) {
  return (
    <section className="space-y-3 text-left">
      <h3 className="text-sm font-medium text-foreground">Frink will run</h3>
      <dl className="space-y-3">
        {commands.setup !== null && <CommandLine label="To set it up" command={commands.setup} />}
        <CommandLine label="To start it" command={commands.start} />
      </dl>
      <p className="text-sm text-muted-foreground">
        {name} runs on this computer with the same access you have, so only add apps you trust.
      </p>
    </section>
  );
}
