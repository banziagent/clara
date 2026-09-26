/**
 * The version and npm name of this build. Both are stamped in by the bundler from
 * `package.json`, the only place either is written down. When the sources run unbundled
 * (tests, scripts) the fallbacks apply.
 */
declare const __CLARA_VERSION__: string | undefined;
declare const __CLARA_PACKAGE__: string | undefined;

export const VERSION: string =
  typeof __CLARA_VERSION__ === 'string' ? __CLARA_VERSION__ : '0.0.0-dev';

/** The name to use in `npx <name> ...` commands that Clara writes into config files. */
export const PACKAGE_NAME: string =
  typeof __CLARA_PACKAGE__ === 'string' ? __CLARA_PACKAGE__ : 'clara';

/** The version of the `.clara` folder format this build reads and writes. */
export const FORMAT_VERSION = 1;
