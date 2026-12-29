import { describe, expect, it } from 'vitest';
import { answeredHeading, type Answers, answersFor, withChoice, withWords } from './answers';

const option = (label: string) => ({ label, description: '' });
const asked = (question: string, multiSelect: boolean) => ({
  question,
  header: '',
  multiSelect,
  options: [option('Red'), option('Blue')],
});
const wall = asked('Which wall?', false);
const shelves = asked('Which shelves?', true);
const none: Answers = { choices: {}, custom: {}, reply: '' };

describe('a single choice', () => {
  it('is the option tapped last', () => {
    const red = withChoice(none, wall, 'Red', false);
    const blue = withChoice(red, wall, 'Blue', false);
    expect(answersFor({ questions: [wall] }, blue)).toEqual({ 'Which wall?': 'Blue' });
    expect(withChoice(blue, wall, 'Blue', true).choices).toEqual(blue.choices);
  });

  it('is a pick or your own words, never both', () => {
    const red = withChoice(none, wall, 'Red', false);
    const own = withWords(red, wall, 'Green');
    expect(answersFor({ questions: [wall] }, own)).toEqual({ 'Which wall?': 'Green' });
    const picked = withChoice(own, wall, 'Blue', false);
    expect(answersFor({ questions: [wall] }, picked)).toEqual({ 'Which wall?': 'Blue' });
    expect(withWords(red, wall, ' ').choices).toEqual(red.choices);
  });
});

it('takes several picks with your own words where any may apply', () => {
  const both = withChoice(withChoice(none, shelves, 'Red', false), shelves, 'Blue', false);
  const own = withWords(both, shelves, ' Green ');
  const prompt = { questions: [shelves] };
  expect(answersFor(prompt, own)).toEqual({ 'Which shelves?': 'Red, Blue, Green' });
  const less = withChoice(own, shelves, 'Red', true);
  expect(answersFor(prompt, less)).toEqual({ 'Which shelves?': 'Blue, Green' });
});

it('has an empty answer for what is not answered, and a reply where nothing is asked', () => {
  expect(answersFor({ questions: [wall] }, none)).toEqual({ 'Which wall?': '' });
  expect(answersFor({ questions: [] }, { ...none, reply: ' Go on. ' })).toEqual({
    reply: 'Go on.',
  });
});

it('says how closed questions ended', () => {
  const questions = [{ label: 'Wall', answer: '' }];
  expect(answeredHeading({ outcome: 'skipped', questions })).toBe('Skipped');
  expect(answeredHeading({ outcome: 'timed_out', questions })).toBe('Timed out');
  expect(answeredHeading({ outcome: 'answered', questions })).toBe('Answered');
  const two = [...questions, ...questions];
  expect(answeredHeading({ outcome: 'answered', questions: two })).toBe('Answered · 2 questions');
  expect(answeredHeading({ outcome: 'answered', questions: [] })).toBe('Question answered');
});
