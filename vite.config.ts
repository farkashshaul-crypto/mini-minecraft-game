import { defineConfig, type Plugin } from 'vite';

function antigravityEmbedHeaders(): Plugin {
  const applyHeaders = (
    _req: unknown,
    res: {
      removeHeader: (name: string) => void;
      getHeader: (name: string) => number | string | string[] | undefined;
      setHeader: (name: string, value: string) => void;
    },
    next: () => void,
  ) => {
    res.removeHeader('X-Frame-Options');
    res.removeHeader('x-frame-options');
    const csp = res.getHeader('Content-Security-Policy');
    if (typeof csp === 'string' && /frame-ancestors/i.test(csp)) {
      const cleaned = csp
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part && !/^frame-ancestors/i.test(part))
        .join('; ');
      if (cleaned) res.setHeader('Content-Security-Policy', cleaned);
      else res.removeHeader('Content-Security-Policy');
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    next();
  };

  return {
    name: 'antigravity-embed-headers',
    configureServer(server) {
      server.middlewares.use(applyHeaders);
    },
    configurePreviewServer(server) {
      server.middlewares.use(applyHeaders);
    },
  };
}

const serverOptions = {
  host: true,
  port: 4173,
  strictPort: false,
  allowedHosts: true as const,
  cors: true,
};

export default defineConfig({
  base: './',
  plugins: [antigravityEmbedHeaders()],
  server: serverOptions,
  preview: serverOptions,
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    modulePreload: false,
    chunkSizeWarningLimit: 750,
  },
});
