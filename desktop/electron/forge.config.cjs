'use strict';
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const webBundle = path.join(__dirname, 'app-web');

function stageWebResources() {
  const distHtml = path.join(repoRoot, 'dist', 'Stagebook.html');
  if (!fs.existsSync(distHtml)) {
    throw new Error('Missing dist/Stagebook.html. Run `python3 build.py` at the repo root first.');
  }
  fs.mkdirSync(webBundle, { recursive: true });
  fs.copyFileSync(distHtml, path.join(webBundle, 'Stagebook.html'));
  fs.copyFileSync(path.join(repoRoot, 'VERSION'), path.join(webBundle, 'VERSION'));
  fs.copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(webBundle, 'LICENSE'));
}

module.exports = {
  packagerConfig: {
    name: 'Stagebook',
    executableName: 'Stagebook',
    appBundleId: 'io.github.yichenlu0119.stagebook',
    appCategoryType: 'public.app-category.productivity',
    asar: true,
    extraResource: [webBundle]
  },
  hooks: {
    generateAssets: async () => {
      stageWebResources();
    }
  },
  makers: [
    {
      name: '@electron-forge/maker-dmg',
      platforms: ['darwin'],
      config: {
        format: 'UDZO'
      }
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin', 'win32']
    },
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: {
        name: 'Stagebook'
      }
    }
  ]
};
