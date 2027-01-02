import { getDatabase } from '../../lib/db';
import { getPreferenceText, setPreference } from '../../lib/db/repos/composer-settings';
import { captureMainException } from '../../lib/sentry/init';
import { showFrinkAt } from '../tray';
import { createMenuBar } from './menu-bar';
import { createNoticing } from './service';

const RULES_KEY = 'noticed.blocked';

export const noticing = createNoticing({
  rules: {
    read: () => getPreferenceText(getDatabase(), RULES_KEY),
    save: (rules) => setPreference(getDatabase(), RULES_KEY, rules),
  },
  menuBar: createMenuBar(),
  showPage: () => showFrinkAt({ view: 'where-was-i' }),
  report: (error) => captureMainException(error, { context: 'noticed' }),
});
