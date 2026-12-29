import { MOBILE_MAX_ATTACHMENTS } from '@frink/shared/types/remote/mobile';
import { expect, it } from 'vitest';
import appConfig from '../../../app.config';

const { plugins = [] } = appConfig({
  projectRoot: '',
  staticConfigPath: null,
  packageJsonPath: null,
  config: { plugins: [] },
});
const names = plugins.map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
const optionsOf = (name: string) => plugins[names.indexOf(name)][1];

it('names the share sheet’s row before expo-sharing, whose file it changes', () => {
  expect(names.indexOf('./plugins/with-share-name.cjs')).toBeGreaterThan(0);
  expect(names.indexOf('./plugins/with-share-name.cjs')).toBeLessThan(
    names.indexOf('expo-sharing'),
  );
});

it('shares the widgets’ app group and takes links, words and as many photos as a message', () => {
  expect(optionsOf('expo-sharing').ios).toMatchObject({
    enabled: true,
    extensionBundleIdentifier: 'dev.frink.mobile.share',
    appGroupId: optionsOf('expo-widgets').groupIdentifier,
    activationRule: { supportsText: true, supportsImageWithMaxCount: MOBILE_MAX_ATTACHMENTS },
  });
});
