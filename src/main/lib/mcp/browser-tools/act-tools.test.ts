import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generalUploadRefusal } from './act-tools';

const home = path.join(path.sep, 'home', 'ada');
const folders = ['Documents', 'Desktop', 'Downloads'].map((name) => path.join(home, name));

describe('generalUploadRefusal', () => {
  it('allows ordinary files in the user folders, at any depth', () => {
    expect(generalUploadRefusal(path.join(home, 'Downloads', 'cv.pdf'), folders)).toBeNull();
    expect(generalUploadRefusal(path.join(home, 'Documents', 'a', 'b.png'), folders)).toBeNull();
  });

  it('refuses hidden files and anything inside a hidden folder', () => {
    for (const file of [
      path.join(home, 'Documents', '.env'),
      path.join(home, 'Desktop', '.git', 'config'),
    ]) {
      expect(generalUploadRefusal(file, folders)).toMatch(/hidden file or sits in a hidden folder/);
    }
  });

  it('refuses the rest of the home folder, such as SSH keys', () => {
    expect(generalUploadRefusal(path.join(home, '.ssh', 'id_rsa'), folders)).toMatch(
      /id_rsa is not in the Documents, Desktop or Downloads folder/,
    );
    expect(generalUploadRefusal(path.join(home, 'Documents-old', 'x.txt'), folders)).toMatch(
      /not in the Documents/,
    );
  });
});
