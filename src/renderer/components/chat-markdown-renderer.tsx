/* eslint-disable max-lines, max-lines-per-function */

import { Button } from '@benord-labs/frink-primitives';
import { Check, Copy } from 'lucide-react';
import { createElement, memo, useCallback, useEffect, useMemo, useState } from 'react';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import { parseMarkdownIntoBlocks, Streamdown, type StreamdownProps } from 'streamdown';
import { FILE_LINK_ELEMENT, remarkFileLinks } from '../lib/file-links/remark-file-links';
import { useCodeTheme } from '../lib/hooks/use-code-theme';
import { MENTION_ELEMENT, MENTION_REMARK_PLUGINS } from '../lib/mentions/remark-mentions';
import { highlightCode } from '../lib/themes/shiki-theme-loader';
import { cn } from '../lib/utils';
import { MarkdownFileLink } from './MarkdownFileLink';
import { MarkdownImage } from './MarkdownImage';
import { MarkdownLink } from './MarkdownLink';
import { MarkdownMention } from './MarkdownMention';
import { MermaidBlock } from './MermaidBlock';

// Extract the Components type from StreamdownProps
type StreamdownComponents = StreamdownProps['components'];

/**
 * Stable remark plugin list — hoisted so every <Streamdown /> receives the same
 * array reference. An inline `[remarkGfm, remarkBreaks]` creates a new array on
 * each render and defeats Streamdown/react-markdown's internal memoization.
 * @internal exported for unit tests that verify reference stability
 */
export const REMARK_PLUGINS = [remarkGfm, remarkBreaks, ...MENTION_REMARK_PLUGINS, remarkFileLinks];

/** Lets our elements and their data through Streamdown's sanitising; exported for tests. */
export const ALLOWED_TAGS = {
  [MENTION_ELEMENT]: ['dataMentionId'],
  [FILE_LINK_ELEMENT]: ['dataPath', 'dataLine', 'dataLabel'],
};

// Wrapper classes shared by ChatMarkdownRenderer and MemoizedMarkdown.
const PROSE_CLASSES = [
  // The space between blocks is set by styles/chat-markdown.css.
  'chat-markdown prose prose-sm max-w-none dark:prose-invert prose-code:before:content-none prose-code:after:content-none',
  // Prevent horizontal overflow on mobile
  'overflow-hidden wrap-break-word',
];

// Regex patterns for emoji stripping - hoisted to module level for performance
const EMOJI_EMOTICONS_REGEX = /[\u{1F600}-\u{1F64F}]/gu;
const EMOJI_SYMBOLS_REGEX = /[\u{1F300}-\u{1F5FF}]/gu;
const EMOJI_TRANSPORT_REGEX = /[\u{1F680}-\u{1F6FF}]/gu;
const EMOJI_FLAGS_REGEX = /[\u{1F1E0}-\u{1F1FF}]/gu;
const EMOJI_SUPPLEMENTAL_REGEX = /[\u{1F900}-\u{1F9FF}]/gu;
const EMOJI_EXTENDED_REGEX = /[\u{1FA00}-\u{1FAFF}]/gu;
const EMOJI_DINGBATS_REGEX = /[\u{2700}-\u{27BF}]/gu;

// Regex patterns for HTML escaping - hoisted to module level for performance
const HTML_AMPERSAND_REGEX = /&/g;
const HTML_LESS_THAN_REGEX = /</g;
const HTML_GREATER_THAN_REGEX = />/g;

/**
 * Aggressive Unicode block cleanup (emoji ranges, dingbats, flags, etc.) — not exact
 * "emoji only." Prefer leaving this off; use when a legacy view needs stripped output.
 */
export function stripEmojis(text: string): string {
  return text
    .replace(EMOJI_EMOTICONS_REGEX, '') // Emoticons
    .replace(EMOJI_SYMBOLS_REGEX, '') // Misc Symbols and Pictographs
    .replace(EMOJI_TRANSPORT_REGEX, '') // Transport and Map
    .replace(EMOJI_FLAGS_REGEX, '') // Flags
    .replace(EMOJI_SUPPLEMENTAL_REGEX, '') // Supplemental Symbols
    .replace(EMOJI_EXTENDED_REGEX, '') // Extended-A
    .replace(EMOJI_DINGBATS_REGEX, ''); // Dingbats
}

// Regex to extract language from className
const LANGUAGE_REGEX = /language-(\w+)/;

// Regex to remove trailing newlines from code content
const TRAILING_NEWLINE_REGEX = /\n$/;

// Escape HTML special characters for safe rendering
function escapeHtml(text: string): string {
  return text
    .replace(HTML_AMPERSAND_REGEX, '&amp;')
    .replace(HTML_LESS_THAN_REGEX, '&lt;')
    .replace(HTML_GREATER_THAN_REGEX, '&gt;');
}

// Code block text sizes matching paragraph text sizes
const codeBlockTextSize = {
  sm: 'text-sm',
  md: 'text-sm',
  lg: 'text-sm',
};

// Code block with copy button using Shiki
function CodeBlock({
  language,
  children,
  themeId,
  size = 'md',
}: {
  language?: string;
  children: string;
  themeId: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [copied, setCopied] = useState(false);
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(children);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [children]);

  // Only use Shiki for known programming languages, not for plaintext/ASCII art
  const shouldHighlight = language && language !== 'plaintext' && language !== 'text';

  useEffect(() => {
    if (!shouldHighlight) return;

    let cancelled = false;

    const highlight = async () => {
      try {
        const html = await highlightCode(children, language, themeId);
        if (!cancelled) {
          setHighlightedHtml(html);
        }
      } catch {
        // Intentionally swallow highlight failures so rendering falls back to escapeHtml content.
      }
    };

    highlight();

    return () => {
      cancelled = true;
    };
  }, [children, language, themeId, shouldHighlight]);

  // For plaintext/ASCII art, just escape and render directly (no Shiki)
  // For code with syntax highlighting, use Shiki output when available
  const htmlContent = shouldHighlight
    ? (highlightedHtml ?? escapeHtml(children))
    : escapeHtml(children);

  return (
    <div className="group/code chat-markdown-block relative rounded-[10px] bg-muted/50 overflow-hidden">
      <Button
        variant="ghost"
        size="icon"
        onClick={handleCopy}
        // Solid, and only there when reached for: a long first line runs underneath it.
        className="absolute top-[6px] right-[6px] p-1 z-2 bg-muted hover:bg-muted opacity-0 transition-opacity duration-150 group-hover/code:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        title={copied ? 'Copied!' : 'Copy code'}
      >
        <div className="relative w-3.5 h-3.5">
          <Copy
            className={cn(
              'absolute inset-0 w-3 h-3 text-muted-foreground transition-[opacity,transform] duration-200 ease-out hover:text-foreground',
              copied ? 'opacity-0 scale-50' : 'opacity-100 scale-100',
            )}
          />
          <Check
            className={cn(
              'absolute inset-0 w-3 h-3 text-muted-foreground transition-[opacity,transform] duration-200 ease-out',
              copied ? 'opacity-100 scale-100' : 'opacity-0 scale-50',
            )}
          />
        </div>
      </Button>
      <pre
        className={cn(
          'm-0 bg-transparent',
          'text-foreground',
          codeBlockTextSize[size],
          'px-4 py-3',
          'overflow-x-auto',
          'whitespace-pre',
          // Force all nested elements to preserve whitespace and have no background
          '**:whitespace-pre **:bg-transparent',
          '[&_pre]:m-0 [&_code]:m-0',
          '[&_pre]:p-0 [&_code]:p-0',
        )}
        style={{
          fontFamily:
            "SFMono-Regular, Menlo, Consolas, 'PT Mono', 'Liberation Mono', Courier, monospace",
          lineHeight: 1.5,
          tabSize: 2,
        }}
      >
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: htmlContent is safely sanitized
            via escapeHtml() for plain text or Shiki for syntax highlighting */}
        <code dangerouslySetInnerHTML={{ __html: htmlContent }} />
      </pre>
    </div>
  );
}

type MarkdownSize = 'sm' | 'md' | 'lg';

type ChatMarkdownRendererProps = {
  content: string;
  /** Size variant: sm for compact views, md for normal, lg for fullscreen */
  size?: MarkdownSize;
  /** Additional className for the wrapper */
  className?: string;
  /** Whether to enable syntax highlighting (default: true) */
  syntaxHighlight?: boolean;
  /** Whether content is being streamed */
  isStreaming?: boolean;
  /**
   * When true, applies {@link stripEmojis} before render (legacy / aggressive cleanup).
   * Default false preserves Unicode emoji in chat and tool panels.
   */
  stripEmojis?: boolean;
};

type HeadingLevel = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

const smallHeading = 'text-sm font-semibold text-foreground leading-snug';

/** Headings grow with the surface; everything else reads the same at every size. */
const headingStyles: Record<MarkdownSize, Record<HeadingLevel, string>> = {
  sm: {
    h1: 'text-base font-semibold text-foreground leading-snug',
    h2: 'text-base font-semibold text-foreground leading-snug',
    h3: smallHeading,
    h4: smallHeading,
    h5: smallHeading,
    h6: smallHeading,
  },
  md: {
    h1: 'text-[1.5em] font-semibold text-foreground leading-[1.3]',
    h2: 'text-[1.5em] font-semibold text-foreground leading-[1.3]',
    h3: 'text-[1.25em] font-semibold text-foreground leading-[1.3]',
    h4: 'text-base font-semibold text-foreground leading-[1.3]',
    h5: smallHeading,
    h6: smallHeading,
  },
  lg: {
    h1: 'text-[1.875em] font-semibold text-foreground leading-[1.3]',
    h2: 'text-[1.5em] font-semibold text-foreground leading-[1.3]',
    h3: 'text-[1.25em] font-semibold text-foreground leading-[1.3]',
    h4: 'text-base font-semibold text-foreground leading-[1.3]',
    h5: smallHeading,
    h6: smallHeading,
  },
};

const BODY = 'text-sm leading-[1.6] text-foreground/90';

const textStyles = {
  p: BODY,
  // The marker hangs outside, so a wrapped line starts under the words and not under the bullet.
  ul: `list-disc list-outside pl-4.5 ${BODY} marker:text-foreground/40`,
  ol: `list-decimal list-outside pl-6 ${BODY} marker:text-muted-foreground marker:tabular-nums`,
  li: 'pl-0.5',
  inlineCode:
    'bg-foreground/6 dark:bg-foreground/10 font-mono text-[85%] rounded px-[0.4em] py-[0.2em] break-all',
  blockquote:
    'border-l-2 border-foreground/15 pl-4 font-normal not-italic [&_p]:text-muted-foreground [&_p]:before:content-none [&_p]:after:content-none',
  hr: 'border-t border-border',
  table: 'w-full border-collapse text-sm',
  thead: 'border-b border-border',
  tbody: '',
  tr: 'not-last:border-b not-last:border-border/60',
  th: 'py-2 pr-6 pl-0 last:pr-0 text-left align-bottom text-xs font-medium text-muted-foreground',
  td: 'py-2 pr-6 pl-0 last:pr-0 align-top leading-normal text-foreground/90',
};

// Custom code component that uses our theme system
function createCodeComponent(codeTheme: string, size: MarkdownSize, isStreaming: boolean = false) {
  return function CodeComponent({
    className,
    children,
  }: {
    className?: string;
    children?: React.ReactNode;
  }) {
    const match = LANGUAGE_REGEX.exec(className || '');
    const language = match ? match[1] : undefined;
    const codeContent = String(children);

    // Check if this is a code block (has language) or inline code
    // Streamdown wraps code blocks in <pre><code>, inline code is just <code>
    const isCodeBlock = language || (codeContent.includes('\n') && codeContent.length > 100);

    if (isCodeBlock) {
      // While streaming, MermaidBlock waits for the source to settle before drawing
      if (language === 'mermaid') {
        return (
          <MermaidBlock
            code={codeContent.replace(TRAILING_NEWLINE_REGEX, '')}
            isStreaming={isStreaming}
          />
        );
      }

      return (
        <CodeBlock language={language} themeId={codeTheme} size={size}>
          {codeContent.replace(TRAILING_NEWLINE_REGEX, '')}
        </CodeBlock>
      );
    }

    // Inline code
    return <span className={textStyles.inlineCode}>{children}</span>;
  };
}

type ElementProps = { children?: React.ReactNode; className?: string; [key: string]: unknown };

/** A markdown element in the chat's own type, beside any class Streamdown gives it. */
function styled(tag: string, style: string) {
  return function StyledElement({ children, className, ...props }: ElementProps) {
    return createElement(tag, { ...props, className: cn(style, className) }, children);
  };
}

const List = styled('ol', textStyles.ol);
const Table = styled('table', textStyles.table);

function OrderedList(props: ElementProps) {
  // Room for three digits, which would otherwise be cut off at the edge.
  const isLong = Number(props.start) > 90;
  return (
    <List
      {...props}
      className={cn('has-[>li:nth-child(100)]:pl-8.5', isLong && 'pl-8.5', props.className)}
    />
  );
}

function MarkdownTable(props: ElementProps) {
  return (
    <div className="chat-markdown-block overflow-x-auto">
      <Table {...props} />
    </div>
  );
}

// Build the Streamdown `components` object for a given (size, codeTheme, isStreaming).
// Pure and deterministic — safe to cache by a composite key so every block/renderer
// shares the same reference (and react-markdown's internal memoization can bail out).
function buildStreamdownComponents(
  size: MarkdownSize,
  codeTheme: string,
  isStreaming: boolean,
): StreamdownComponents {
  const styles = { ...textStyles, ...headingStyles[size] };
  // Cast mirrors the previous inline usage (`components={components as StreamdownComponents}`).
  // Streamdown's component typings use strict per-tag HTMLAttributes; our loose
  // `[key: string]: unknown` prop shape matches at runtime but not structurally.
  const builtComponents = {
    h1: styled('h1', styles.h1),
    h2: styled('h2', styles.h2),
    h3: styled('h3', styles.h3),
    h4: styled('h4', styles.h4),
    h5: styled('h5', styles.h5),
    h6: styled('h6', styles.h6),
    p: styled('p', styles.p),
    ul: styled('ul', styles.ul),
    ol: OrderedList,
    li: styled('li', styles.li),
    strong: styled('strong', 'font-semibold text-foreground'),
    em: styled('em', 'italic'),
    blockquote: styled('blockquote', styles.blockquote),
    hr: styled('hr', styles.hr),
    table: MarkdownTable,
    thead: styled('thead', styles.thead),
    tbody: styled('tbody', styles.tbody),
    tr: styled('tr', styles.tr),
    th: styled('th', styles.th),
    td: styled('td', styles.td),
    pre: ({ children }: { children?: React.ReactNode; [key: string]: unknown }) => <>{children}</>,
    code: createCodeComponent(codeTheme, size, isStreaming),
    a: MarkdownLink,
    img: MarkdownImage,
    // A <picture> source loads its address with no click. The image inside still asks.
    source: () => null,
    [MENTION_ELEMENT]: MarkdownMention,
    [FILE_LINK_ELEMENT]: MarkdownFileLink,
  };
  return builtComponents as unknown as StreamdownComponents;
}

// Module-level cache so every renderer/block with the same (size, codeTheme, isStreaming)
// shares ONE components reference. Without this, 120 MemoizedMarkdownBlock instances each
// built their own useMemo'd object (same shape, different refs) — defeating Streamdown's
// internal memo and forcing react-markdown (`Ct`) to re-render on every parent update.
const componentsCache = new Map<string, StreamdownComponents>();

/**
 * Returns a cached Streamdown `components` object for the given (size, codeTheme,
 * isStreaming) tuple. The cache is module-level so every block/renderer with the
 * same inputs shares ONE reference — this is what lets Streamdown's internal
 * memoization skip re-rendering `Ct` (react-markdown) when only siblings updated.
 * @internal exported for unit tests that verify the cache contract
 */
export function getStreamdownComponents(
  size: MarkdownSize,
  codeTheme: string,
  isStreaming: boolean,
): StreamdownComponents {
  const key = `${size}|${codeTheme}|${isStreaming ? 1 : 0}`;
  let components = componentsCache.get(key);
  if (!components) {
    components = buildStreamdownComponents(size, codeTheme, isStreaming);
    componentsCache.set(key, components);
  }
  return components;
}

export const ChatMarkdownRenderer = memo(function ChatMarkdownRenderer({
  content,
  size = 'md',
  className,
  isStreaming = false,
  stripEmojis: shouldStripEmojis = false,
}: ChatMarkdownRendererProps) {
  const codeTheme = useCodeTheme();

  const processedContent = useMemo(
    () => (shouldStripEmojis ? stripEmojis(content) : content),
    [content, shouldStripEmojis],
  );

  const components = getStreamdownComponents(size, codeTheme, isStreaming);

  return (
    <div className={cn(PROSE_CLASSES, className)}>
      <Streamdown
        key={codeTheme}
        mode="streaming"
        components={components}
        remarkPlugins={REMARK_PLUGINS}
        allowedTags={ALLOWED_TAGS}
        isAnimating={isStreaming}
        parseIncompleteMarkdown={isStreaming}
        controls={false}
        skipHtml
      >
        {processedContent}
      </Streamdown>
    </div>
  );
});

// ============================================================================
// MEMOIZED MARKDOWN - Block-level memoization for streaming performance
// ============================================================================
// Parse markdown into blocks and memoize each one, so only the trailing block
// re-renders while a reply streams.

// Individual block - only re-renders when its content changes
const MemoizedMarkdownBlock = memo(
  function MemoizedMarkdownBlock({
    content,
    size,
    codeTheme,
  }: {
    content: string;
    size: MarkdownSize;
    codeTheme: string;
  }) {
    // Shared across all blocks with the same (size, codeTheme) — module-level cache
    // keeps the reference stable so Streamdown/react-markdown can skip re-renders
    // when only unrelated siblings updated.
    const components = getStreamdownComponents(size, codeTheme, false);

    // Don't render empty blocks
    if (!content.trim()) return null;

    return (
      // Streamdown skips a render when only `components` changed, so new code colours need the key.
      <Streamdown
        key={codeTheme}
        mode="static"
        components={components}
        remarkPlugins={REMARK_PLUGINS}
        allowedTags={ALLOWED_TAGS}
        controls={false}
        skipHtml
      >
        {content}
      </Streamdown>
    );
  },
  (prevProps, nextProps) => {
    // Only re-render if content or styling actually changed
    return (
      prevProps.content === nextProps.content &&
      prevProps.size === nextProps.size &&
      prevProps.codeTheme === nextProps.codeTheme
    );
  },
);

MemoizedMarkdownBlock.displayName = 'MemoizedMarkdownBlock';

// Main memoized markdown component - splits into blocks and memoizes each
export const MemoizedMarkdown = memo(
  function MemoizedMarkdown({
    content,
    id,
    size = 'sm',
    className,
    stripEmojis: shouldStripEmojis = false,
  }: {
    content: string;
    id: string;
    size?: MarkdownSize;
    className?: string;
    /**
     * When true, applies {@link stripEmojis} before parsing (legacy / aggressive cleanup).
     * Default false matches user bubbles and shows emoji in assistant markdown.
     */
    stripEmojis?: boolean;
  }) {
    const codeTheme = useCodeTheme();

    const processedContent = useMemo(
      () => (shouldStripEmojis ? stripEmojis(content) : content),
      [content, shouldStripEmojis],
    );

    const blocks = useMemo(() => {
      try {
        return parseMarkdownIntoBlocks(processedContent);
      } catch {
        return [processedContent];
      }
    }, [processedContent]);

    // Index keys keep the streaming trailing block (and its code highlight) mounted across chunks.
    return (
      <div className={cn(PROSE_CLASSES, className)}>
        {blocks.map((block, index) => (
          <MemoizedMarkdownBlock
            key={`${id}-${index}`}
            content={block}
            size={size}
            codeTheme={codeTheme}
          />
        ))}
      </div>
    );
  },
  (prev, next) =>
    prev.content === next.content &&
    prev.id === next.id &&
    prev.size === next.size &&
    prev.className === next.className &&
    prev.stripEmojis === next.stripEmojis,
);

MemoizedMarkdown.displayName = 'MemoizedMarkdown';
