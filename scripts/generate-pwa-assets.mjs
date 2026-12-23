// Pure-Node PNG generator (using built-in zlib) for crisp pixel-art isometric app icons.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public');
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

// CRC32 helper for PNG chunks
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePNG(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function hash(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function drawIcon(size) {
  const grid = 24;
  const pxData = Buffer.alloc(size * size * 4);

  const setPx = (x, y, r, g, b) => {
    const i = (y * size + x) * 4;
    pxData[i] = r;
    pxData[i + 1] = g;
    pxData[i + 2] = b;
    pxData[i + 3] = 255;
  };

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    const gy = Math.floor(ny * grid);
    // Crisp sky gradient backdrop
    const skyR = Math.round(92 + (190 - 92) * ny);
    const skyG = Math.round(170 + (230 - 170) * ny);
    const skyB = Math.round(230 + (252 - 230) * ny);

    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const gx = Math.floor(nx * grid);
      let r = skyR;
      let g = skyG;
      let b = skyB;

      // Pixel-grid isometric grass block centered at (0.5, 0.5)
      const dx = nx - 0.5;
      const dy = ny - 0.52;
      const adx = Math.abs(dx);
      // Diamond top: centered at (0, -0.14), half-w = 0.34, half-h = 0.17
      const inTop = adx / 0.34 + Math.abs(dy + 0.14) / 0.17 <= 1.0;
      const sideEdge = dy - (0.03 - (0.34 - adx) * 0.5);
      const inLeft = dx <= 0 && dx >= -0.34 && sideEdge >= 0 && sideEdge <= 0.33;
      const inRight = dx > 0 && dx <= 0.34 && sideEdge >= 0 && sideEdge <= 0.33;

      const noise = hash(gx, gy);
      if (inTop) {
        if (noise > 0.65) [r, g, b] = [115, 198, 66];
        else if (noise > 0.25) [r, g, b] = [94, 174, 52];
        else [r, g, b] = [78, 150, 42];
        // Tiny warm sun highlight on upper left rim
        if (dy < -0.24) {
          r = Math.min(255, r + 18);
          g = Math.min(255, g + 18);
        }
      } else if (inLeft) {
        const grassLip = 0.08 + (hash(gx, 3) * 0.06);
        if (sideEdge < grassLip) {
          [r, g, b] = noise > 0.45 ? [88, 162, 48] : [70, 134, 38];
        } else {
          [r, g, b] = noise > 0.6 ? [146, 98, 56] : noise > 0.25 ? [126, 82, 46] : [104, 65, 36];
        }
      } else if (inRight) {
        const grassLip = 0.08 + (hash(gx, 7) * 0.06);
        if (sideEdge < grassLip) {
          [r, g, b] = noise > 0.45 ? [68, 128, 38] : [54, 108, 30];
        } else {
          [r, g, b] = noise > 0.6 ? [116, 74, 42] : noise > 0.25 ? [96, 61, 34] : [78, 49, 27];
        }
      } else if (Math.abs(nx - 0.78) < 0.075 && Math.abs(ny - 0.2) < 0.075) {
        // Tiny glowing sun square in top-right sky
        [r, g, b] = [255, 240, 150];
      }

      // Crisp dark border around cube silhouette
      const outline =
        (Math.abs(adx / 0.34 + Math.abs(dy + 0.14) / 0.17 - 1.0) < 0.055 && dy <= 0.03) ||
        (Math.abs(adx - 0.34) < 0.014 && dy >= -0.14 && dy <= 0.19) ||
        (Math.abs(dx) < 0.01 && dy >= 0.02 && dy <= 0.36) ||
        (adx <= 0.34 && Math.abs(sideEdge - 0.33) < 0.016);
      if (outline && !inTop) {
        [r, g, b] = [28, 36, 30];
      }

      setPx(x, y, r, g, b);
    }
  }
  return encodePNG(size, size, pxData);
}

for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  fs.writeFileSync(path.join(PUBLIC_DIR, name), drawIcon(size));
}

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#5caae6"/>
      <stop offset="1" stop-color="#bee6fc"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#sky)"/>
  <polygon points="32,12 52,22 32,32 12,22" fill="#63b33a" stroke="#1e2d1b" stroke-width="2" stroke-linejoin="round"/>
  <polygon points="12,22 32,32 32,52 12,42" fill="#8b5a33" stroke="#1e2d1b" stroke-width="2" stroke-linejoin="round"/>
  <polygon points="12,22 32,32 32,39 27,36 22,38 17,33 12,31" fill="#559c30"/>
  <polygon points="52,22 32,32 32,52 52,42" fill="#6d4425" stroke="#1e2d1b" stroke-width="2" stroke-linejoin="round"/>
  <polygon points="52,22 32,32 32,39 37,37 42,35 47,33 52,30" fill="#447e25"/>
</svg>
`;
fs.writeFileSync(path.join(PUBLIC_DIR, 'favicon.svg'), faviconSvg);

const manifest = {
  name: 'מיני-מיינקראפט עברי',
  short_name: 'מיני-מיינקראפט',
  description: 'משחק קוביות תלת-ממדי רגוע ומלוטש לאייפד מיני',
  lang: 'he',
  dir: 'rtl',
  start_url: './',
  display: 'standalone',
  orientation: 'any',
  background_color: '#8cc9ef',
  theme_color: '#6cb6ea',
  icons: [
    { src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
    { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
  ],
};
fs.writeFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(PUBLIC_DIR, '.nojekyll'), '');

console.log('Generated PWA assets in public/:', fs.readdirSync(PUBLIC_DIR).join(', '));
