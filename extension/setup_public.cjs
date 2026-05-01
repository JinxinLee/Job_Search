const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
const publicDir = path.join(projectRoot, 'public');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function copyFile(src, dest) {
  if (!fs.existsSync(src)) {
    console.warn(`Skip missing file: ${src}`);
    return;
  }
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    return;
  }
  ensureDir(dest);
  for (const entry of fs.readdirSync(src)) {
    const from = path.join(src, entry);
    const to = path.join(dest, entry);
    if (fs.lstatSync(from).isDirectory()) {
      copyDir(from, to);
    } else {
      copyFile(from, to);
    }
  }
}

ensureDir(publicDir);
copyFile(path.join(projectRoot, 'manifest.json'), path.join(publicDir, 'manifest.json'));
copyDir(path.join(projectRoot, 'assets', 'icons'), path.join(publicDir, 'assets', 'icons'));

const pdfjsBuild = path.join(projectRoot, 'node_modules', 'pdfjs-dist', 'build');
copyFile(path.join(pdfjsBuild, 'pdf.min.mjs'), path.join(publicDir, 'lib', 'pdf.min.mjs'));
copyFile(path.join(pdfjsBuild, 'pdf.worker.min.mjs'), path.join(publicDir, 'lib', 'pdf.worker.min.mjs'));

const mammothDir = path.join(projectRoot, 'node_modules', 'mammoth');
copyFile(path.join(mammothDir, 'mammoth.browser.min.js'), path.join(publicDir, 'lib', 'mammoth.browser.min.js'));

console.log('Public assets prepared.');
