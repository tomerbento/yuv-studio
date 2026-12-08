// Import by file path (REST /assets/import and the MCP import_media tool) stays: agents on this computer point the
// studio at footage where it already is. What it may read is limited to media files under a few folders:
//
//   STUDIO_IMPORT_ROOTS   folders separated by the OS path separator (":" on Linux/macOS, ";" on Windows) or commas.
//                         Default: the home folder and the studio's data folder. "*" turns the limit off.
//
// The path is resolved to its real location first (symlinks followed), so a link inside an allowed folder that
// points at /etc or ~/.ssh is judged by where it really leads. Secret folders inside an allowed root (~/.ssh, cloud
// credentials, .env files) are refused even then, and the file must carry a media extension; probe() in media.ts
// then checks that ffprobe really sees a video, audio or image container.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA } from './store';
import { mediaExt } from './media';

const WIN = process.platform === 'win32';
const norm = (p: string) => (WIN ? p.toLowerCase() : p);
const real = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

export function importRoots(): string[] | null {
  const raw = (process.env.STUDIO_IMPORT_ROOTS || '').trim();
  if (raw === '*') return null;
  const list = raw ? raw.split(new RegExp(`[${path.delimiter === ';' ? ';' : ':'},]`)).map((s) => s.trim()).filter(Boolean) : [os.homedir(), DATA];
  return [...new Set(list.map((r) => real(path.resolve(r.replace(/^~(?=$|[\\/])/, os.homedir())))))];
}

/** Folders and files that are never media, whatever root they sit under. */
const SECRET_DIRS = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.password-store', '.git', 'gcloud', '.config/gcloud']);
const SYSTEM_ROOTS = WIN ? [] : ['/etc', '/proc', '/sys', '/dev', '/boot', '/root', '/var/run', '/run'];

const refuse = (msg: string) => Object.assign(new Error(msg), { status: 403 });
const inside = (child: string, parent: string) => {
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
};

function judge(file: string, roots: string[] | null) {
  for (const r of SYSTEM_ROOTS) if (inside(file, r)) throw refuse(`Importing from ${r} is not allowed`);
  const parts = norm(file).split(/[\\/]+/);
  for (let i = 0; i < parts.length; i++) if (SECRET_DIRS.has(parts[i]) || SECRET_DIRS.has(`${parts[i]}/${parts[i + 1]}`)) throw refuse('Importing from a credentials folder is not allowed');
  if (/^\.env(\.|$)/i.test(path.basename(file))) throw refuse('Importing .env files is not allowed');
  if (!mediaExt(file)) throw refuse('Only video, audio and image files can be imported (by extension)');
  if (roots && !roots.some((r) => inside(file, r))) throw refuse(`This file is outside the folders the studio may import from (${roots.join(', ')}). Add its folder to STUDIO_IMPORT_ROOTS, or upload the file.`);
}

/** The real path of a file that may be imported, or an error that says why not. */
export function checkImportPath(input: string): string {
  const raw = String(input || '').trim();
  if (!raw) throw Object.assign(new Error('path is required'), { status: 400 });
  if (raw.includes('\0')) throw refuse('Invalid path');
  if (!path.isAbsolute(raw)) throw Object.assign(new Error('Give an absolute file path'), { status: 400 });
  const roots = importRoots();
  // System, credential and non-media paths are refused as written (without revealing whether they exist), then
  // everything is judged again where the path really leads, including the allowed folders.
  judge(path.resolve(raw), null);
  if (!fs.existsSync(raw)) throw Object.assign(new Error(`File not found: ${raw}`), { status: 400 });
  const file = real(raw);
  if (!fs.statSync(file).isFile()) throw refuse('Only regular files can be imported');
  judge(file, roots);
  return file;
}
