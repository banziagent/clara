import { describe, expect, it } from 'vitest';
import { HIDDEN, isSecretName, redact } from '../../../library/conductor/redact.js';
import { fc } from '../../helpers/property.js';

// Every value below is made up in the shape its issuer uses; none is or was a real secret.
const SHAPES: ReadonlyArray<readonly [string, string, string]> = [
  ['a GitHub token', 'token=ghp_FAKE0123456789abcdefFAKE0123456789', 'token=[hidden]'],
  ['a fine-grained GitHub token', 'github_pat_11FAKE0123456789_abcdefghij', '[hidden]'],
  ['an npm token', 'npm_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE12', '[hidden]'],
  [
    'an sk- key',
    'ANTHROPIC_API_KEY sk-ant-api03-FAKEFAKEFAKEFAKEFAKE',
    'ANTHROPIC_API_KEY [hidden]',
  ],
  ['a Stripe key', 'sk_live_FAKEFAKEFAKEFAKE1234', '[hidden]'],
  ['an AWS key id', 'aws AKIAFAKEFAKEFAKEFAKE end', 'aws [hidden] end'],
  ['a Slack token', 'xoxb-1234567890-FAKEFAKEFAKE', '[hidden]'],
  ['a Google API key', 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK', '[hidden]'],
  ['a JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.FAKEsignatureFAKE', '[hidden]'],
  [
    'a private key',
    'before\n-----BEGIN RSA PRIVATE KEY-----\nMIIFAKE\nFAKE==\n-----END RSA PRIVATE KEY-----\nafter',
    'before\n[hidden]\nafter',
  ],
  [
    'a private key the tail cut',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXkt',
    '[hidden]',
  ],
  [
    'a bearer header',
    'Authorization: Bearer FAKEFAKEFAKEFAKEFAKE.x',
    'Authorization: Bearer [hidden]',
  ],
  [
    'a password in a URL',
    'git clone https://grace:hunter2-FAKE@example.com/r.git',
    'git clone https://grace:[hidden]@example.com/r.git',
  ],
];

describe('redact', () => {
  it.each(SHAPES)('hides %s', (_what, text, shown) => {
    expect(redact(text)).toBe(shown);
  });

  it('hides the value of every variable whose name says it is secret, wherever it shows', () => {
    const env = {
      GITHUB_TOKEN: 'plain-looking-value-1',
      DB_PASSWORD: 'correct horse battery',
      MYAPIKEY: 'k3y-without-a-shape',
      SESSION_COOKIE: 'c00kie-value-123',
      HOME: '/home/grace',
    };
    const text = `GITHUB_TOKEN=plain-looking-value-1\nconnect("correct horse battery")\nk3y-without-a-shape and c00kie-value-123 in /home/grace`;
    expect(redact(text, env)).toBe(
      `GITHUB_TOKEN=${HIDDEN}\nconnect("${HIDDEN}")\n${HIDDEN} and ${HIDDEN} in /home/grace`,
    );
  });

  it('leaves short values alone, so a flag such as CI_TOKEN=1 does not hide every 1', () => {
    expect(redact('1 test passed', { CI_TOKEN: '1', AUTH: 'true' })).toBe('1 test passed');
  });

  it('hides a longer value whole when a shorter one is inside it', () => {
    const env = { A_TOKEN: 'abcdefgh', B_TOKEN: 'abcdefgh-and-more' };
    expect(redact('x abcdefgh-and-more y abcdefgh', env)).toBe(`x ${HIDDEN} y ${HIDDEN}`);
  });

  it('never leaves a secret variable value in the text, wherever it is put', () => {
    const value = fc.stringMatching(/^[A-Za-z0-9_+/=.-]{8,40}$/);
    const name = fc.constantFrom(
      'GITHUB_TOKEN',
      'NPM_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'PGPASSWORD',
      'API_KEY',
    );
    fc.assert(
      fc.property(name, value, fc.string(), fc.string(), (key, secret, before, after) => {
        expect(redact(`${before}${secret}${after}`, { [key]: secret })).not.toContain(secret);
      }),
    );
  });

  it('leaves ordinary test output as it was', () => {
    const output = 'PASS src/sign-in.test.ts (12 tests)\nTests: 52 passed, 52 total\nDone in 4.20s';
    expect(redact(output, { PATH: '/usr/bin:/bin', HOME: '/home/grace', TERM: 'xterm' })).toBe(
      output,
    );
  });
});

describe('isSecretName', () => {
  it('knows secret names by a word in them', () => {
    for (const name of [
      'GITHUB_TOKEN',
      'GH_TOKEN',
      'NPM_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'PGPASSWORD',
      'OPENAI_API_KEY',
      'SSH_AUTH_SOCK',
      'GHTOKEN',
      'SENTRY_DSN',
      'my_pat',
    ]) {
      expect(isSecretName(name), name).toBe(true);
    }
    for (const name of [
      'PATH',
      'HOME',
      'TERM',
      'MONKEY',
      'GIT_AUTHOR_NAME',
      'KEYBOARD',
      'CI',
      'NODE_ENV',
    ]) {
      expect(isSecretName(name), name).toBe(false);
    }
  });
});
