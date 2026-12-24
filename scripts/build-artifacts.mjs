import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ARTIFACT_DIR =
  process.env.ARTIFACT_DIR ||
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/c59b7eab-c42e-4440-960d-4daaa611117a';

const rawHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const faviconSvg = fs.readFileSync(path.join(DIST, 'favicon.svg'), 'utf8');
const faviconDataUrl = `data:image/svg+xml;base64,${Buffer.from(faviconSvg).toString('base64')}`;

// Locate compiled JS asset emitted by Vite
const scriptMatch = rawHtml.match(/<script\b[^>]*src="\.\/assets\/([^"]+\.js)"[^>]*><\/script>/i);
if (!scriptMatch) {
  throw new Error('Could not find compiled JS script tag in dist/index.html');
}
const jsFilename = scriptMatch[1];
let jsCode = fs.readFileSync(path.join(DIST, 'assets', jsFilename), 'utf8');

// Strip any Vite modulepreload polyfill if ever present
jsCode = jsCode.replace(
  /^\(function\(\)\{let e=document\.createElement\([`'"]link[`'"]\)\.relList;[\s\S]*?fetch\(e\.href,n\)\}\}\)\(\);?/,
  '',
);

// Escape any literal closing script sequence inside strings
jsCode = jsCode.replace(/<\/script/gi, '<\\/script');

// 1. Remove script tag & any modulepreload link from <head>
let bundled = rawHtml.replace(/<script\b[^>]*src="\.\/assets\/[^"]+\.js"[^>]*><\/script>\s*/gi, '');
bundled = bundled.replace(/<link\b[^>]*rel="modulepreload"[^>]*>\s*/gi, '');

// 2. Inline CSS into <head>
bundled = bundled.replace(
  /<link\b[^>]*rel="stylesheet"[^>]*href="\.\/assets\/([^"]+\.css)"[^>]*>/gi,
  (_match, cssFile) => {
    const css = fs.readFileSync(path.join(DIST, 'assets', cssFile), 'utf8');
    return `<style>\n${css}\n</style>`;
  },
);

// 3. Remove external file links (manifest / apple-touch-icon) and inline SVG favicon as data URL
bundled = bundled.replace(/<link\b[^>]*rel="manifest"[^>]*>\s*/gi, '');
bundled = bundled.replace(/<link\b[^>]*rel="apple-touch-icon"[^>]*>\s*/gi, '');
bundled = bundled.replace(
  /<link\b[^>]*rel="icon"[^>]*href="\.\/favicon\.svg"[^>]*>/gi,
  () => `<link rel="icon" type="image/svg+xml" href="${faviconDataUrl}" />`,
);

// 4. Build classic non-module IIFE <script> with emergency Hebrew diagnostic fallback and place right before </body>
const classicScript = `<script>
(function() {
  "use strict";
  function __showEmergencyDiag(msg) {
    try {
      var b = document.getElementById("diag-banner");
      var r = document.getElementById("diag-reason");
      if (b && r) {
        r.textContent = String(msg || "כשל בטעינת המשחק");
        b.hidden = false;
        var btn = document.getElementById("btn-diag-reload");
        if (btn && !btn.onclick) btn.onclick = function() { window.location.reload(); };
        var cls = document.getElementById("btn-diag-close");
        if (cls && !cls.onclick) cls.onclick = function() { b.hidden = true; };
      }
    } catch (_) {}
  }
  window.addEventListener("error", function(ev) {
    var reason = (ev && ev.error && ev.error.message) ? ev.error.message : (ev && ev.message ? ev.message : "שגיאת הרצה בדפדפן");
    if (/ResizeObserver loop/i.test(String(reason))) return;
    __showEmergencyDiag(reason);
  });
  window.addEventListener("unhandledrejection", function(ev) {
    var reason = (ev && ev.reason && ev.reason.message) ? ev.reason.message : String((ev && ev.reason) || "שגיאה בפעולה אסינכרונית");
    __showEmergencyDiag(reason);
  });
  try {
${jsCode}
  } catch (err) {
    __showEmergencyDiag(err && err.message ? err.name + ": " + err.message : String(err));
  }
})();
</script>`;

bundled = bundled.replace(/<\/body>/i, () => `${classicScript}\n</body>`);

// 5. Strict structural assertions on the single-file distribution
const headSection = bundled.slice(0, bundled.toLowerCase().indexOf('</head>'));
const htmlBeforeScript = bundled.slice(0, bundled.indexOf('<script>'));
if (/type\s*=\s*["']module["']/i.test(bundled)) {
  throw new Error('Validation failed: type="module" still present in single-file HTML');
}
if (bundled.includes('modulepreload')) {
  throw new Error('Validation failed: modulepreload still present in single-file HTML');
}
if (/<script\b/i.test(headSection)) {
  throw new Error('Validation failed: <script> found inside <head>');
}
if (!/<\/script>\s*<\/body>/i.test(bundled)) {
  throw new Error('Validation failed: <script> is not immediately before </body>');
}
if (/\b(?:src|href)\s*=\s*["'](?!data:|#)[^"']+["']/i.test(htmlBeforeScript)) {
  throw new Error('Validation failed: external src/href found in single-file HTML markup');
}

// Write standalone single-file HTML outputs
const rootSingleFile = path.join(ROOT, 'mini_minecraft_hebrew.html');
const distSingleFile = path.join(DIST, 'mini_minecraft_hebrew.html');
const distIndexFile = path.join(DIST, 'index.html');
fs.writeFileSync(rootSingleFile, bundled, 'utf8');
fs.writeFileSync(distSingleFile, bundled, 'utf8');
fs.writeFileSync(distIndexFile, bundled, 'utf8');

if (fs.existsSync(ARTIFACT_DIR)) {
  const standaloneArtifact = path.join(ARTIFACT_DIR, 'mini_minecraft_hebrew.html');
  fs.writeFileSync(standaloneArtifact, bundled, 'utf8');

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
  const inlineArtifact = path.join(ARTIFACT_DIR, 'mini_minecraft_inline.html');
  fs.writeFileSync(inlineArtifact, inlineHtml, 'utf8');
}

// Remove split assets folder from dist so dist/index.html is genuinely standalone (while keeping icons/manifest for optional HTTP PWA requests)
fs.rmSync(path.join(DIST, 'assets'), { recursive: true, force: true });

console.log(
  'Built verified classic single-file HTML:',
  `size=${(Buffer.byteLength(bundled) / 1024).toFixed(0)}KB`,
  '(0 type="module", 0 modulepreload, <script> before </body>, 0 external deps)',
);
