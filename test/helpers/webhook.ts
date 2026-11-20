/**
 * A webhook on this machine, for the tests of `notify` (D14): it keeps every post it is sent
 * and answers as a test asks, so no test reaches the network. Close it in `afterEach`.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface LocalWebhook {
  /** Its address, whose path stands for the secret a real webhook's path is. */
  url: string;
  /** The path alone, to check that it is never printed. */
  secret: string;
  posts: { path: string; headers: IncomingHttpHeaders; body: unknown }[];
  /** Resolves when `count` posts have arrived. */
  received(count: number): Promise<void>;
  close(): Promise<void>;
}

export interface WebhookOptions {
  /** The status every post is answered with. */
  status?: number;
  /** Never answers, as a webhook that is down but still takes connections. */
  hang?: boolean;
  /** Answers with a redirect to this address instead. */
  redirect?: string;
}

export async function localWebhook(options: WebhookOptions = {}): Promise<LocalWebhook> {
  const posts: LocalWebhook['posts'] = [];
  const waiting: { count: number; done: () => void }[] = [];
  const server: Server = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk: Buffer) => {
      text += chunk.toString('utf8');
    });
    request.on('end', () => {
      posts.push({ path: request.url ?? '', headers: request.headers, body: JSON.parse(text) });
      for (const wait of waiting.filter((entry) => posts.length >= entry.count)) wait.done();
      if (options.hang) return;
      if (options.redirect !== undefined) {
        response.writeHead(307, { location: options.redirect });
      } else {
        response.writeHead(options.status ?? 204);
      }
      response.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const secret = '/hooks/T0SECRET/B0SECRET/xoxSECRETpath';
  return {
    url: `http://127.0.0.1:${port}${secret}`,
    secret,
    posts,
    received: (count) =>
      posts.length >= count
        ? Promise.resolve()
        : new Promise<void>((done) => waiting.push({ count, done })),
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
