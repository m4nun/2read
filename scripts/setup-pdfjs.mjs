import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'packages/foliate-js/vendor/pdfjs');
const destDir = path.join(root, 'public/vendor/pdfjs');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry.endsWith('.map') || entry === 'pdf.mjs' || entry === 'pdf.worker.mjs') continue; // Keep bundle slim
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

fs.mkdirSync(destDir, { recursive: true });
copyRecursive(srcDir, destDir);

// foliate-js/pdf.js looks for pdf.worker.min.mjs
const workerSrc = path.join(srcDir, 'pdf.worker.mjs');
const workerMinDest = path.join(destDir, 'pdf.worker.min.mjs');
if (fs.existsSync(workerSrc)) {
  fs.copyFileSync(workerSrc, workerMinDest);
}

console.log('[setup-pdfjs] Copied pdfjs assets to public/vendor/pdfjs');
