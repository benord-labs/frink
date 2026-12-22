import { spokenText } from './spoken-text';

/** A finished reply as the sentences to read aloud, without its code, tables and markdown. */
export const splitSentences = (markdown: string): string[] => spokenText(markdown, true).sentences;

/** The same, as text that splits into the same sentences again. */
export const speakableText = (markdown: string): string => splitSentences(markdown).join('\n');
