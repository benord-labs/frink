import claudeLogo from '@iconify-icons/simple-icons/claude';
import cursorLogo from '@iconify-icons/simple-icons/cursor';
import copilotLogo from '@iconify-icons/simple-icons/githubcopilot';
import opencodeLogo from '@iconify-icons/simple-icons/opencode';
import { type AiProviderId, aiProvider } from '../ai-providers';

type Icon = typeof claudeLogo;

/** Each provider's own mark, or null for one with none, so it never borrows another's. OpenAI's is in
 * a set of its own, of which each app brings its copy. A missing type is a legacy Claude account. */
export function aiProviderIcons(openaiLogo: Icon) {
  const icons = {
    'claude-code': claudeLogo,
    codex: openaiLogo,
    opencode: opencodeLogo,
    copilot: copilotLogo,
    cursor: cursorLogo,
    grok: null,
  } satisfies Record<AiProviderId, Icon | null>;
  return (provider: string | null | undefined): Icon | null => {
    const id = aiProvider(provider)?.id;
    return id ? icons[id] : null;
  };
}
