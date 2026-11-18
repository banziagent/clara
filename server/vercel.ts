/**
 * vercel.json, written by `npm run docs` and held to this by the docs gate, so the headers
 * Vercel sends with the static web app are always the ones Clara's server sends (D-139).
 */
import { SECURITY_HEADERS } from './http.js';

export function vercelConfig(): string {
  const config = {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    buildCommand: 'npm run build',
    outputDirectory: 'dist/web',
    installCommand: 'npm ci --ignore-scripts',
    framework: null,
    // The app answers every /api/ path from one function.
    rewrites: [{ source: '/api/(.*)', destination: '/api' }],
    functions: { 'api/index.mjs': { maxDuration: 60 } },
    headers: [
      {
        source: '/(.*)',
        headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({ key, value })),
      },
      {
        source: '/assets/(.*)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ],
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}
