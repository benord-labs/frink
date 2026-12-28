import { useAtomValue, useSetAtom } from 'jotai';
import type { ReactNode } from 'react';
import {
  AppWindow,
  CircleAlert,
  Columns2,
  FileSearch,
  FolderPlus,
  FolderTree,
  ListTodo,
  type LucideIcon,
  MessageSquare,
  Plus,
  Search,
  Workflow,
} from 'lucide-react';
import { AppIcon } from '@/components/AppIcon';
import { ProjectIcon } from '@/components/ProjectIcon';
import { useSettingsNavigation } from '@/hooks/useSettingsNavigation';
import { LAUNCH_FLAGS } from '../../../shared/launch-flags';
import type { AppListItem } from '../../../shared/types/apps';
import type { BotProfile, BotStatus } from '../../../shared/types/bot';
import type { BriefRow } from '../../../shared/types/brief';
import type { TrayTarget } from '../../../shared/types/tray';
import { useApps } from '../apps/use-apps';
import {
  hideFlowChatsAtom,
  leaveOverlayStackForChatSurfaceAtom,
  openAppAtom,
  openDestinationAtom,
  type SettingsTab,
} from '../atoms';
import { useBotSummary } from '../bot/use-bot-summary';
import { isBuildProjectPath } from '../build-project';
import type { ShortcutActionId } from '../hotkeys';
import { SETTINGS_NAV_SECTIONS } from '../settings/settings-pages';
import { trpc } from '../trpc';
import { findRows, type GoToGroup, type GoToRow, MAX_GROUP_ROWS } from './find-rows';

type Chat = {
  id: string;
  name: string | null;
  projectId: string | null;
  /** Set on a chat a Flow opened. */
  taskId: string | null;
};
type Project = {
  id: string;
  name: string;
  path: string;
  gitProvider: string | null;
  gitOwner: string | null;
};

export type GoToRoutes = {
  /** The chat on screen, which there is no going to. */
  currentChatId: string | null;
  /** The chat has a folder, so its files can be searched and browsed. */
  hasFiles: boolean;
  openTarget: (target: TrayTarget) => void;
  /** Opens a new chat, with the project chosen and the words typed in, never sent. */
  startChat: (start: { prompt?: string; projectId?: string }) => void;
  runAction: (id: string) => void;
};

/** A form that adds something. */
export type GoToFormKind = 'app' | 'folder';

/** What the box itself adds to its rows. */
type GoToParts = {
  renderFace: (look: BotProfile, mood: BotStatus) => ReactNode;
  openForm: (form: GoToFormKind) => void;
};

type Page = {
  id: Parameters<typeof openDestinationAtom.write>[2];
  label: string;
  icon: LucideIcon;
  shortcutId: ShortcutActionId;
  isOn: boolean;
};

/** Frink's own full pages. */
const PAGES: Page[] = [
  {
    id: 'flows',
    label: 'Flows',
    icon: Workflow,
    shortcutId: 'open-flows',
    isOn: LAUNCH_FLAGS.flows,
  },
  {
    id: 'workqueue',
    label: 'Work Queue',
    icon: ListTodo,
    shortcutId: 'open-work-queue',
    isOn: LAUNCH_FLAGS.workQueue,
  },
];

type Action = Pick<Page, 'label' | 'icon'> & { id: ShortcutActionId; needsFiles?: boolean };

/** Shortcuts worth finding by name. Nothing here may stop, archive or delete. */
const ACTIONS: Action[] = [
  { id: 'new-agent-split', label: 'Split view', icon: Columns2 },
  { id: 'file-search', label: 'Search files', icon: FileSearch, needsFiles: true },
  { id: 'find-in-files', label: 'Find in files', icon: Search, needsFiles: true },
  { id: 'toggle-files', label: 'Browse files', icon: FolderTree, needsFiles: true },
];

/** Settings pages with their sub-pages, whose first one is the page itself. */
const SETTINGS_PAGES = SETTINGS_NAV_SECTIONS.flatMap(({ tabs }) =>
  tabs.flatMap(({ views, ...page }) => [
    page,
    ...(views?.slice(1) ?? []).map((view) => ({ ...view, icon: page.icon, keywords: page.label })),
  ]),
);

/** Why an app's page has nothing to show yet; it opens all the same. */
function appDetail({ local }: AppListItem): string | undefined {
  if (local?.state.phase === 'stopped') return 'Not running';
  if (local?.state.phase === 'changed') return 'Needs your OK';
  return undefined;
}

function chatRows(chats: Chat[], projects: Project[], openTarget: GoToRoutes['openTarget']) {
  const projectNames = new Map(projects.map(({ id, name }) => [id, name]));
  return chats.map(({ id, name, projectId }): GoToRow => {
    const project = projectId ? projectNames.get(projectId) : undefined;
    return {
      id: `chat:${id}`,
      label: name || 'Untitled chat',
      detail: project,
      keywords: project,
      icon: <MessageSquare />,
      go: () => openTarget({ chatId: id }),
    };
  });
}

function needRow(need: BriefRow, openTarget: GoToRoutes['openTarget']): GoToRow {
  return {
    id: `need:${need.key}`,
    label: need.chat,
    detail: need.title,
    icon: <CircleAlert className="text-warning" />,
    go: () => openTarget(need.target),
  };
}

/** Where the box can lead: what needs the person and their last chats, or what matches the words. */
export function useGoToRows(
  query: string,
  routes: GoToRoutes,
  { renderFace, openForm }: GoToParts,
): GoToGroup[] {
  const { currentChatId, hasFiles, openTarget, startChat, runAction } = routes;
  const { data: needs = [] } = trpc.brief.needs.useQuery();
  const { data: chats = [], isFetched: hasChats } = trpc.chats.list.useQuery({});
  const { data: projects = [], isFetched: hasProjects } = trpc.projects.list.useQuery();
  const { data: apps = [], isFetched: hasApps } = useApps();
  const { summary: bot, profile } = useBotSummary();
  const hideFlowChats = useAtomValue(hideFlowChatsAtom);
  const openDestination = useSetAtom(openDestinationAtom);
  const openApp = useSetAtom(openAppAtom);
  const showChat = useSetAtom(leaveOverlayStackForChatSurfaceAtom);
  const { openSettingsTab } = useSettingsNavigation();

  if (!query.trim()) {
    const waiting = needs.slice(0, MAX_GROUP_ROWS);
    const listed = new Set([currentChatId, ...waiting.map(({ chatId }) => chatId)]);
    const recent = chats.filter(({ id, taskId }) => !listed.has(id) && !(hideFlowChats && taskId));
    return [
      { heading: 'Needs you', rows: waiting.map((need) => needRow(need, openTarget)) },
      {
        heading: 'Recent chats',
        rows: chatRows(recent.slice(0, MAX_GROUP_ROWS), projects, openTarget),
      },
    ].filter(({ rows }) => rows.length > 0);
  }

  const found = findRows(
    [
      // First, so its name finds it ahead of anything else that starts the same way.
      {
        heading: 'Your bot',
        rows: LAUNCH_FLAGS.inAppBrowser
          ? [
              {
                id: 'bot',
                label: profile.name,
                alias: 'bot',
                icon: renderFace(profile, bot?.status ?? 'idle'),
                go: () => openTarget({ view: 'bot' }),
              },
            ]
          : [],
      },
      {
        heading: 'Apps',
        rows: apps.map((app) => ({
          id: `app:${app.id}`,
          label: app.name,
          detail: appDetail(app),
          icon: <AppIcon icon={app.icon} />,
          go: () => openApp(app.id),
        })),
      },
      {
        heading: 'Pages',
        rows: PAGES.filter(({ isOn }) => isOn).map(({ id, label, icon: Icon, shortcutId }) => ({
          id: `page:${id}`,
          label,
          icon: <Icon />,
          shortcutId,
          go: () => openDestination(id),
        })),
      },
      { heading: 'Chats', rows: chatRows(chats, projects, openTarget) },
      {
        heading: 'Projects',
        rows: projects.map((project) => ({
          id: `project:${project.id}`,
          label: project.name,
          detail: 'New chat',
          icon: (
            <ProjectIcon
              gitOwner={project.gitOwner}
              gitProvider={project.gitProvider}
              isBuild={isBuildProjectPath(project.path)}
            />
          ),
          go: () => startChat({ projectId: project.id }),
        })),
      },
      {
        heading: 'Settings',
        rows: SETTINGS_PAGES.map(({ id, label, keywords, icon: Icon }) => ({
          id: `settings:${id satisfies SettingsTab}`,
          label,
          keywords: `${keywords ?? ''} settings`,
          icon: <Icon />,
          keepsFlow: true,
          go: () => openSettingsTab(id),
        })),
      },
      {
        heading: 'Actions',
        rows: [
          {
            id: 'action:new-chat',
            label: 'New chat',
            icon: <Plus />,
            shortcutId: 'new-workspace',
            go: () => startChat({}),
          },
          ...ACTIONS.filter(({ needsFiles }) => hasFiles || !needsFiles).map(
            ({ id, label, icon: Icon }): GoToRow => ({
              id: `action:${id}`,
              label,
              icon: <Icon />,
              shortcutId: id,
              go: () => {
                // A page in front of the chat would hide what it opens.
                showChat();
                runAction(id);
              },
            }),
          ),
          {
            id: 'action:new-folder',
            label: 'New folder',
            keywords: 'add folder create project',
            icon: <FolderPlus />,
            keepsFlow: true,
            go: () => openForm('folder'),
          },
          ...(LAUNCH_FLAGS.inAppBrowser
            ? [
                {
                  id: 'action:add-app',
                  label: 'Add app',
                  keywords: 'new app connect',
                  icon: <AppWindow />,
                  keepsFlow: true,
                  go: () => openForm('app'),
                },
              ]
            : []),
        ],
      },
    ],
    query,
  );
  if (found.length > 0 || !hasChats || !hasApps || !hasProjects) return found;
  const prompt = query.trim();
  return [
    {
      heading: 'No matches',
      rows: [
        {
          id: 'start-chat',
          label: 'Start a chat with this',
          detail: prompt,
          icon: <Plus />,
          go: () => startChat({ prompt }),
        },
      ],
    },
  ];
}
