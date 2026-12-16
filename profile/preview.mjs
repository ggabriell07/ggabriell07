// Writes profile/preview.html: the README cards in light and dark at GitHub's README width.
// Open it with any static server from the repo root, e.g. `npx serve .` then /profile/preview.html
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const readme = await readFile(path.join(dir, '..', 'README.md'), 'utf8');
const cardsHtml = readme
  .split('\n')
  .filter((l) => !l.startsWith('# ') && !l.startsWith('<!--'))
  .join('\n')
  .replace(/<details>[\s\S]*<\/details>/, '')
  .replace(/profile\/cards\//g, 'cards/');

const column = (mode) => {
  const html = cardsHtml
    .replace(/<source[^>]*>/g, '')
    .replace(/-light\.svg/g, `-${mode}.svg`);
  return `<section class="${mode}"><h2>${mode}</h2>${html}</section>`;
};

await writeFile(path.join(dir, 'preview.html'), `<!doctype html>
<meta charset="utf-8"><title>Profile preview</title>
<style>
body{margin:0;display:flex;gap:24px;padding:24px;background:#888;font-family:system-ui}
section{width:830px;padding:16px 24px;border-radius:8px}
.light{background:#ffffff}.dark{background:#0d1117;color:#e6edf3}
h2{font-size:14px;text-transform:uppercase;opacity:.6}
p{margin:0 0 8px}img{vertical-align:top}
</style>
${column('light')}${column('dark')}`);
console.log('preview: wrote profile/preview.html');
