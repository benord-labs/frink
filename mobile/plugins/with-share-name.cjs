// The share sheet would read "expo-sharing-extension"; expo-sharing has no option for the name. List
// this BEFORE expo-sharing: Expo runs same-type mods last-registered first, and its mod writes the file.
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const TARGET = 'expo-sharing-extension';
const FROM = '<key>CFBundleDisplayName</key>';

const escaped = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

module.exports = (config) =>
  withDangerousMod(config, [
    'ios',
    (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, TARGET, 'Info.plist');
      const [head, tail, ...more] = fs.readFileSync(file, 'utf8').split(FROM);
      if (!tail || more.length)
        throw new Error('with-share-name: no display name to set; list it before expo-sharing');
      const name = `<string>${escaped(cfg.name)}</string>`;
      fs.writeFileSync(file, head + FROM + tail.replace(/<string>[^<]*<\/string>/, () => name));
      return cfg;
    },
  ]);
