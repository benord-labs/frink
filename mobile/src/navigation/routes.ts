import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  useNavigation,
  type CompositeNavigationProp,
  type NavigationProp,
  type NavigatorScreenParams,
} from '@react-navigation/native';

export type DecisionTarget = { type: 'question' | 'permission'; id: string };
/** Every screen a tab's stack can hold; each tab registers the subset it needs. */
export type RootRoutes = {
  Chats: undefined;
  Queue: undefined;
  Flows: undefined;
  /** No `id` is a new chat: a blank conversation that is made on the computer when it is first used.
   *  `ask` is text the composer adds to its draft once, such as a line picked in Changes. */
  Chat:
    | {
        id?: string;
        subChatId?: string;
        decisionTarget?: DecisionTarget;
        projectId?: string;
        ask?: string;
        /** Opened from the bot's row, whose chat may be newer than the overview. */
        bot?: true;
        /** The piece of the bot's work to open its chat on; null for the end of the chat. */
        botItem?: string | null;
        /** Opened from the chat that asked it, which a relaunch reopens instead: no list leads here. */
        isSubAgent?: true;
      }
    | undefined;
  /** What the agent changed in a chat's worktree. */
  Changes: { chatId: string };
  /** The pages the bot's jobs were on. */
  BotPages: undefined;
  Flow: { id: string };
  Run: { id: string };
  /** Hands-free voice mode for one conversation. */
  Voice: { id: string; subChatId: string };
};
export type TabRoutes = {
  ChatsTab: NavigatorScreenParams<RootRoutes> | undefined;
  FlowsTab: NavigatorScreenParams<RootRoutes> | undefined;
  QueueTab: NavigatorScreenParams<RootRoutes> | undefined;
};
export type AppRoutes = {
  Tabs: NavigatorScreenParams<TabRoutes> | undefined;
  Settings: undefined;
  /** One of the computer's apps, by its id there. */
  App: { id: string };
};

type ScreenNavigation = CompositeNavigationProp<
  NativeStackNavigationProp<RootRoutes>,
  CompositeNavigationProp<NavigationProp<TabRoutes>, NativeStackNavigationProp<AppRoutes>>
>;

/** A screen's own tab stack; tab switches and the Settings sheet are handed to its parents. */
export function useRootNavigation() {
  return useNavigation<ScreenNavigation>();
}
