import {
  Brain,
  Eye,
  Gauge,
  Keyboard,
  type LucideIcon,
  PlugZap,
  Settings,
  Shield,
  Smartphone,
  ToolCase,
  Volume2,
} from 'lucide-react';
import type { SettingsSubview } from '@/components/dialogs/settings-tabs/SettingsSubviewPage';
import type { SettingsTab } from '../atoms';

export type SettingsPageDefinition = {
  id: Exclude<SettingsTab, `project-${string}`>;
  label: string;
  icon: LucideIcon;
  /** A consolidated page's one sentence, fixed across its sub-views. */
  description?: string;
  /** What someone might type to find this page, beyond its name. */
  keywords?: string;
  /** A consolidated page's sub-views; the item is active on any of their tab ids. */
  views?: readonly [SettingsSubview, ...SettingsSubview[]];
};

type SettingsNavSection = {
  label: string;
  tabs: readonly SettingsPageDefinition[];
};

/** Every page of Settings, in the order its sidebar lists them. */
export const SETTINGS_NAV_SECTIONS: readonly SettingsNavSection[] = [
  {
    label: 'General',
    tabs: [
      {
        id: 'preferences',
        label: 'Preferences',
        icon: Settings,
        keywords: 'notifications sounds sidebar keep awake menu bar brief catch up privacy',
      },
      { id: 'usage', label: 'Usage', icon: Gauge, keywords: 'limits plan cost' },
      {
        id: 'appearance',
        label: 'Appearance',
        icon: Eye,
        keywords: 'theme dark light mode colours colors font transparency',
      },
      { id: 'keyboard', label: 'Shortcuts', icon: Keyboard, keywords: 'keyboard keys hotkeys' },
      {
        id: 'voice',
        label: 'Voice',
        icon: Volume2,
        keywords: 'talk microphone dictation read aloud speech',
      },
      { id: 'mobile', label: 'Mobile', icon: Smartphone, keywords: 'phone pair' },
    ],
  },
  {
    label: 'Agent setup',
    tabs: [
      {
        id: 'models',
        label: 'AI providers',
        icon: Brain,
        keywords: 'models accounts sign in login claude codex',
      },
      {
        id: 'integrations',
        label: 'Plugins',
        description: 'Connect the apps your agents work with, like GitHub, Linear and Slack.',
        icon: PlugZap,
        keywords: 'integrations connect',
        views: [
          { id: 'integrations', label: 'Directory' },
          { id: 'mcp', label: 'MCP servers' },
        ],
      },
      {
        id: 'skills',
        label: 'Skills & agents',
        description: 'Reusable skills and specialist agents your AI can call on.',
        icon: ToolCase,
        views: [
          { id: 'skills', label: 'Skills' },
          { id: 'agents', label: 'Custom agents' },
          { id: 'hooks', label: 'Hooks' },
        ],
      },
    ],
  },
  {
    label: 'Security',
    tabs: [
      {
        id: 'permissions',
        label: 'Permissions',
        icon: Shield,
        keywords: 'allow approve login password',
      },
    ],
  },
];
