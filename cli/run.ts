import { VERSION } from '../library/version.js';

/** Everything the CLI touches in the outside world, so tests can drive it in-process. */
export interface CliIO {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Record<string, string | undefined>;
  cwd: string;
  isTTY: boolean;
}

/** Runs one command and returns its exit code: 0 success, 1 error, 2 bad usage, 3 refused. */
export async function run(argv: string[], io: CliIO): Promise<number> {
  const [first] = argv;
  if (first === undefined || first === 'help' || first === '--help' || first === '-h') {
    io.stdout(
      `clara ${VERSION}\nProject management for software teams that work with coding agents.\n`,
    );
    return 0;
  }
  if (first === '--version' || first === '-v' || first === '-V') {
    io.stdout(
      argv.includes('--json') ? `${JSON.stringify({ version: VERSION })}\n` : `${VERSION}\n`,
    );
    return 0;
  }
  io.stderr(`Unknown command "${first}".\nRun \`clara --help\` to see what is available.\n`);
  return 2;
}
