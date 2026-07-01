const { downloadArtifact } = require('@electron/get');
const extract = require('extract-zip');
const fs = require('fs');
const path = require('path');

const electronDir = path.join(__dirname, '..', 'node_modules', 'electron');
const { version } = require(path.join(electronDir, 'package.json'));

console.log('Electron version to download:', version);
console.log('Platform:', process.platform, 'Arch:', process.arch);

downloadArtifact({
  version,
  artifactName: 'electron',
  platform: process.platform,
  arch: process.arch
}).then(zipPath => {
  console.log('Download complete. Zip path:', zipPath);
  console.log('Extracting to:', path.join(electronDir, 'dist'));
  
  // Ensure dist folder exists
  const distDir = path.join(electronDir, 'dist');
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }

  return extract(zipPath, { dir: distDir }).then(() => {
    console.log('Extraction complete!');
    const platformPath = process.platform === 'win32' ? 'electron.exe' : 'electron';
    fs.writeFileSync(path.join(electronDir, 'path.txt'), platformPath);
    console.log('Wrote path.txt');
  });
}).catch(err => {
  console.error('Error during Electron install:', err);
});
