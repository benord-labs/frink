import { spokenText } from './spoken-text';

/** A finished reply as the sentences to read aloud, without its code, tables and markdown. */
export const splitSentences = (markdown: string): string[] => spokenText(markdown, true).sentences;
