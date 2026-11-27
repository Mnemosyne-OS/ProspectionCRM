import { defineConfig, type Plugin, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * DEV ONLY: `/__relay?url=https://…` fetches a company page server-side, the way
 * the host's social.fetch does in the shell (HTTPS, browser User-Agent, 12 s,
 * redirects followed), so the site reader can be proven in a plain browser.
 * `configureServer` exists only for `vite` (dev); a build has no relay.
 */
function devRelay(): Plugin {
  return {
    name: 'prospection-dev-relay',
    configureServer(server) {
      server.middlewares.use('/__relay', async (req, res) => {
        const target = new URL(req.url ?? '', 'http://relay').searchParams.get('url') ?? '';
        const fail = (status: number, code: string) => {
          res.statusCode = status;
          res.setHeader('x-relay-error', code);
          res.end();
        };
        if (!/^https:\/\//i.test(target)) return fail(400, 'ONLY_HTTPS_URLS_ALLOWED');
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 12_000);
        try {
          const r = await fetch(target, {
            signal: ctrl.signal,
            redirect: 'follow',
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'text/html,*/*' },
          });
          if (!r.ok) return fail(502, `HTTP_${r.status}`);
          res.setHeader('content-type', r.headers.get('content-type') ?? 'text/html');
          res.end(Buffer.from(await r.arrayBuffer()));
        } catch (err) {
          console.warn('[prospection-crm relay]', target, err instanceof Error ? err.message : err);
          fail(502, ctrl.signal.aborted ? 'TIMEOUT' : 'NETWORK');
        } finally {
          clearTimeout(timer);
        }
      });
    },
  };
}

// Standard cartridge configuration (copied from mnemo-cartridge-boilerplate).
// The port is registered in apps/dev-ports.json; `pnpm check:ports` enforces it.
export default defineConfig({
  plugins: [react(), devRelay()],
  base: './', // Vital for the mnemo-plugin:// protocol
  server: {
    host: '127.0.0.1',
    port: 5250,
    strictPort: true,
    cors: true
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true
  },
  // Both extensions on purpose: a .test.tsx collected by nobody keeps a suite
  // green while never running it (see the boilerplate's notes).
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}']
  }
} as UserConfig & { test: Record<string, unknown> });
