// Vercel's entry for the hosted board (D-139). `npm run build` makes dist/hosted.js, and
// vercel.json sends every /api/ request here, where the app answers it. The web app itself
// is served as static files from dist/web, with the same security headers.
import { hostedHandler } from '../dist/hosted.js';

const handle = hostedHandler(process.env);

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
