import { CommonActions, StackActions, type NavigationState } from '@react-navigation/routers';
import type { MobileBot } from '@frink/shared/types/remote/mobile-bot';
import type { RootRoutes } from './routes';

/** The chat that takes what was shared: the bot's, or a new one on a computer that knows no bot. */
export async function chatForShares(
  bot: Pick<MobileBot, 'chatId'> | undefined,
  /** Makes the bot's chat, the first time. */
  makeChat: () => Promise<{ chatId: string }>,
): Promise<RootRoutes['Chat']> {
  if (!bot) return undefined;
  return { id: bot.chatId ?? (await makeChat()).chatId, bot: true };
}

/** Brings that chat to the front of the Chats tab: back to it when it is open there, else on top. */
export function shareActions(root: NavigationState | undefined, chat: RootRoutes['Chat']) {
  const tabs = root?.routes.find((route) => route.name === 'Tabs')?.state;
  const stack = tabs?.routes.find((route) => route.name === 'ChatsTab')?.state;
  const show = CommonActions.navigate('Tabs', { screen: 'ChatsTab' }, { pop: true });
  const above = [...(stack?.routes ?? [])].reverse().findIndex(({ name, params }) => {
    const id = params && 'id' in params ? params.id : undefined;
    return name === 'Chat' && id === chat?.id;
  });
  if (above === 0) return [show];
  const move = above > 0 ? StackActions.pop(above) : StackActions.push('Chat', chat);
  return [show, { ...move, target: stack?.key }];
}
