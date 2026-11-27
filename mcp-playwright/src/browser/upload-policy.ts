import { extname, resolve, sep } from 'node:path';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTENSIONS = new Set(['.txt', '.png', '.jpg', '.pdf', '.zip']);

export function assertUploadAllowed(path: string, size: number, isFile: boolean, allowDir: string): string {
  const full = resolve(path);
  const root = resolve(allowDir);
  const inAllowDir = full.startsWith(root + sep) || full === root;
  if (!inAllowDir) throw new Error('UPLOAD_PATH_BLOCKED');
  if (!isFile || size > MAX_UPLOAD_BYTES || !ALLOWED_UPLOAD_EXTENSIONS.has(extname(full).toLowerCase())) {
    throw new Error('UPLOAD_FILE_BLOCKED');
  }
  return full;
}
