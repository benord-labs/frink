import type { Voice } from '../../../../shared/types/voice';

type Accent = { letter: string; name: string; code: string; female: string; male: string };

/** The model's voices. Their ids begin with `letter`, and it reads them in the language `code`. */
const ACCENTS: Accent[] = [
  {
    letter: 'b',
    name: 'British English',
    code: 'en-gb',
    female: 'emma isabella alice lily',
    male: 'george fable lewis daniel',
  },
  {
    letter: 'a',
    name: 'American English',
    code: 'en-us',
    female: 'heart bella nicole aoede kore sarah alloy nova sky jessica river',
    male: 'michael fenrir puck echo eric liam onyx adam santa',
  },
  { letter: 'e', name: 'Spanish', code: 'es', female: 'dora', male: 'alex santa' },
  { letter: 'f', name: 'French', code: 'fr-fr', female: 'siwis', male: '' },
  { letter: 'h', name: 'Hindi', code: 'hi', female: 'alpha beta', male: 'omega psi' },
  { letter: 'i', name: 'Italian', code: 'it', female: 'sara', male: 'nicola' },
  { letter: 'p', name: 'Brazilian Portuguese', code: 'pt-br', female: 'dora', male: 'alex santa' },
];

const voicesOf = ({ letter, name: accent, ...names }: Accent, sex: 'female' | 'male'): Voice[] =>
  names[sex].split(' ').flatMap((name) =>
    name
      ? [
          {
            id: `${letter}${sex[0]}_${name}`,
            name: name[0].toUpperCase() + name.slice(1),
            detail: `${accent}, ${sex}`,
          },
        ]
      : [],
  );

/** The first voice, Emma, is the default. */
export const LOCAL_VOICES: Voice[] = ACCENTS.flatMap((accent) => [
  ...voicesOf(accent, 'female'),
  ...voicesOf(accent, 'male'),
]);

/** The model refuses a voice read in another voice's language. */
export const languageOf = (voiceId: string): string =>
  ACCENTS.find(({ letter }) => letter === voiceId[0])?.code ?? ACCENTS[0].code;
