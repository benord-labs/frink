import { createContext, useContext, useMemo, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { EnrichedMarkdownText } from 'react-native-enriched-markdown';
import { chatLinkId } from '@frink/shared/lib/chat-links';
import { Text } from '../text';
import { useTheme, type Theme } from '../theme';
import { type CanOpen, safeWebLink, sanitizeMarkdown } from './sanitize';

/** The chats the words here may link to. Without it, such a link is its words. */
export const ChatLinks = createContext<{
  canOpen: CanOpen;
  open: (subChatId: string) => void;
} | null>(null);

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

// Sizes come from the app's type ramp (22/17/16/14): no 13, 11 or 10pt, even inside markdown.
function markdownStyle(t: Theme) {
  const body = {
    color: t.text,
    fontSize: 16,
    lineHeight: 25,
    marginTop: 0,
    marginBottom: 14,
  };
  // Nearer to what it heads than to what came before.
  const heading = { ...body, fontWeight: '600', marginTop: 14, marginBottom: 6 };
  return {
    paragraph: body,
    h1: { ...heading, fontSize: 22, lineHeight: 28, fontWeight: '700' },
    h2: { ...heading, fontSize: 17, lineHeight: 24 },
    h3: { ...heading, fontSize: 16, lineHeight: 24 },
    h4: { ...heading, fontSize: 16, lineHeight: 24 },
    h5: { ...heading, fontSize: 16, lineHeight: 24 },
    h6: { ...heading, fontSize: 16, lineHeight: 24, color: t.secondary },
    list: {
      ...body,
      bulletColor: t.muted,
      markerColor: t.muted,
      gapWidth: 10,
      itemSpacing: 6,
    },
    link: { color: t.accent, underline: false },
    strong: { color: t.text },
    code: {
      fontFamily: MONO,
      fontSize: 14,
      color: t.text,
      backgroundColor: t.fill,
      borderColor: t.borderSubtle,
    },
    codeBlock: {
      ...body,
      fontFamily: MONO,
      fontSize: 14,
      lineHeight: 21,
      color: t.secondary,
      backgroundColor: t.fill,
      borderColor: t.borderSubtle,
      borderWidth: 1,
      borderRadius: 12,
      padding: 14,
    },
    blockquote: {
      ...body,
      color: t.secondary,
      borderColor: t.border,
      borderWidth: 2,
      gapWidth: 12,
    },
    table: {
      ...body,
      fontSize: 14,
      lineHeight: 20,
      borderColor: t.borderSubtle,
      borderWidth: 1,
      headerBackgroundColor: 'transparent',
      headerTextColor: t.muted,
      rowEvenBackgroundColor: 'transparent',
      rowOddBackgroundColor: 'transparent',
      cellPaddingHorizontal: 10,
      cellPaddingVertical: 8,
    },
    thematicBreak: {
      color: t.border,
      height: 1,
      marginTop: 14,
      marginBottom: 14,
    },
  };
}

export function Markdown({ content }: { content: string }) {
  const t = useTheme();
  const [error, setError] = useState<string | null>(null);
  const chats = useContext(ChatLinks);
  const canOpen = chats?.canOpen;
  const markdown = useMemo(() => sanitizeMarkdown(content, canOpen), [content, canOpen]);
  async function openLink({ url }: { url: string }) {
    const chat = chatLinkId(url);
    if (chat) return chats?.open(chat);
    if (!safeWebLink(url)) return;
    try {
      await Linking.openURL(url);
      setError(null);
    } catch {
      setError('Could not open this link. Copy it and open it in your browser.');
    }
  }
  return (
    <View style={{ minWidth: 0, gap: 8 }}>
      <EnrichedMarkdownText
        markdown={markdown}
        flavor="github"
        selectable
        allowFontScaling
        enableLinkPreview={false}
        enableTaskListItemToggle={false}
        // A single line break holds, as on the computer.
        md4cFlags={{ latexMath: false, hardSoftBreaks: true }}
        onLinkPress={(event) => void openLink(event)}
        onLinkLongPress={() => undefined}
        selectionColor={t.accent}
        markdownStyle={markdownStyle(t)}
      />
      {error && (
        <Text variant="secondary" color="danger">
          {error}
        </Text>
      )}
    </View>
  );
}
