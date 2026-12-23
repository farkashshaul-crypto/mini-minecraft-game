import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ARTIFACT_DIR =
  process.env.ARTIFACT_DIR ||
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/c59b7eab-c42e-4440-960d-4daaa611117a';

const htmlTemplate = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const faviconSvg = fs.readFileSync(path.join(DIST, 'favicon.svg'), 'utf8');
const faviconDataUrl = `data:image/svg+xml;base64,${Buffer.from(faviconSvg).toString('base64')}`;

// Inline CSS (<link rel="stylesheet" href="./assets/...css">)
let bundled = htmlTemplate.replace(
  /<link\b[^>]*rel="stylesheet"[^>]*href="\.\/assets\/([^"]+\.css)"[^>]*>/g,
  (_match, file) => {
    const css = fs.readFileSync(path.join(DIST, 'assets', file), 'utf8');
    return `<style>\n${css}\n</style>`;
  },
);

// Replace external/relative PWA links so zero network or 404 requests occur in file:// or sandboxed iframes
bundled = bundled.replace(/<link\b[^>]*rel="manifest"[^>]*>\s*/g, '');
bundled = bundled.replace(/<link\b[^>]*rel="apple-touch-icon"[^>]*>\s*/g, '');
bundled = bundled.replace(
  /<link\b[^>]*rel="icon"[^>]*href="\.\/favicon\.svg"[^>]*>/g,
  () => `<link rel="icon" type="image/svg+xml" href="${faviconDataUrl}" />`,
);

// Inline JS (<script type="module" crossorigin src="./assets/...js"></script>)
// Use function replacer so `$` sequences in minified Three.js remain verbatim,
// and escape literal `</script` so the HTML parser never closes the tag early.
bundled = bundled.replace(
  /<script\b[^>]*src="\.\/assets\/([^"]+\.js)"[^>]*><\/script>/g,
  (_match, file) => {
    const js = fs
      .readFileSync(path.join(DIST, 'assets', file), 'utf8')
      .replace(/<\/script/gi, '<\\/script');
    return `<script type="module">\n${js}\n</script>`;
  },
);

const standalonePath = path.join(ARTIFACT_DIR, 'mini_minecraft_hebrew.html');
fs.writeFileSync(standalonePath, bundled, 'utf8');

const inlineOverrideCss = `<style id="inline-embed-override">
html, body {
  position: static !important;
  inset: auto !important;
  width: 100% !important;
  height: auto !important;
  overflow: hidden !important;
  background: transparent !important;
}
#app {
  position: relative !important;
  inset: auto !important;
  width: 100% !important;
  height: 600px !important;
  border-radius: 16px !important;
  overflow: hidden !important;
}
@media (max-width: 680px) {
  #app {
    height: 440px !important;
  }
}
#app:fullscreen, #app:-webkit-full-screen {
  height: 100% !important;
  border-radius: 0 !important;
}
</style>`;

const inlineHtml = bundled.replace('</head>', () => `${inlineOverrideCss}\n</head>`);
const inlinePath = path.join(ARTIFACT_DIR, 'mini_minecraft_inline.html');
fs.writeFileSync(inlinePath, inlineHtml, 'utf8');

console.log(
  'Built artifacts:',
  `standalone=${(Buffer.byteLength(bundled) / 1024).toFixed(0)}KB`,
  `inline=${(Buffer.byteLength(inlineHtml) / 1024).toFixed(0)}KB`,
);
