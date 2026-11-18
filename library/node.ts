/**
 * Clara's library for Node: everything in `clara`, plus what needs the file system.
 * Import `clara-ipm/node` in Node. Import `clara-ipm` in a browser, a worker or a GitHub Action
 * that reads the board through the API.
 */
export * from './index.js';
export type { DiskStorage, DiskStorageOptions } from './storage/fs.js';
export { diskLocalStore, diskStorage } from './storage/fs.js';
