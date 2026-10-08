/**
 * Hides secrets in text Clara is about to keep. What a check prints goes into the board's
 * activity log, which is committed and pushed, and D15 says secrets never enter the repo or a
 * log. A test that fails often prints its environment or its config, so two nets are cast:
 *
 * - the values of environment variables whose names say they are secret, wherever they show;
 * - the shapes that well-known tokens and keys have, wherever they came from.
 *
 * Neither net is complete: a secret with an ordinary name and no known shape gets through.
 * That is why a passing check keeps no output at all, and a failing one keeps only its end.
 */

/** What a hidden secret is replaced with. */
export const HIDDEN = '[hidden]';

/** Words that, as a part of a variable's name, say its value is secret. */
const SECRET_WORDS = new Set([
  'TOKEN',
  'SECRET',
  'PASSWORD',
  'PASSWD',
  'PASS',
  'PASSPHRASE',
  'CREDENTIAL',
  'CREDENTIALS',
  'PRIVATE',
  'KEY',
  'APIKEY',
  'AUTH',
  'SESSION',
  'COOKIE',
  'PAT',
  'DSN',
]);
/** The same words run together with others, as in GHTOKEN or MYAPIKEY. */
const SECRET_INSIDE = /TOKEN|SECRET|PASSWORD|PASSWD|APIKEY|CREDENTIAL/;
/** Shorter values are too likely to be ordinary words, such as `true` or `1`. */
const MIN_VALUE = 8;

/** Whether an environment variable's name says its value is secret. */
export function isSecretName(name: string): boolean {
  const upper = name.toUpperCase();
  if (SECRET_INSIDE.test(upper)) return true;
  return upper.split(/[^A-Z0-9]+/).some((part) => SECRET_WORDS.has(part));
}

/** Tokens and keys by their shape: the prefixes their issuers give them. */
const SHAPES: ReadonlyArray<readonly [RegExp, string]> = [
  // GitHub: personal, OAuth, user-to-server, server-to-server, refresh, and fine-grained.
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, HIDDEN],
  [/\bnpm_[A-Za-z0-9]{30,}/g, HIDDEN],
  // Anthropic, OpenAI and others that start with sk-.
  [/\bsk-[A-Za-z0-9_-]{20,}/g, HIDDEN],
  // Stripe live and test keys, secret and restricted.
  [/\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, HIDDEN],
  // AWS access key ids, long-lived and temporary.
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, HIDDEN],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, HIDDEN],
  // Google API keys.
  [/\bAIza[0-9A-Za-z_-]{35}/g, HIDDEN],
  // JSON Web Tokens: three base64url parts, the first a JSON object.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, HIDDEN],
  // A private key, to its end or to the end of the text when the tail cut it.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    HIDDEN,
  ],
  // An Authorization header's credentials, keeping the scheme so the line still reads.
  [/\b(Bearer|Basic|token)( +)[A-Za-z0-9._~+/=-]{16,}/gi, `$1$2${HIDDEN}`],
  // A password in a URL: https://user:password@host keeps the user and the host.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+):[^\s@/]+@/gi, `$1:${HIDDEN}@`],
];

/**
 * `text` with every secret it can find replaced by `[hidden]`: the values of `env`'s secret
 * variables first, longest first so one value inside another is hidden whole, then the shapes.
 */
export function redact(text: string, env: Record<string, string | undefined> = {}): string {
  let result = text;
  const values = Object.entries(env)
    .filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[1].trim().length >= MIN_VALUE && isSecretName(entry[0]),
    )
    .map(([, value]) => value.trim())
    .sort((a, b) => b.length - a.length);
  for (const value of new Set(values)) result = result.split(value).join(HIDDEN);
  for (const [shape, replacement] of SHAPES) result = result.replace(shape, replacement);
  return result;
}
