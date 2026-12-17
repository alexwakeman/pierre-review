import type { PrFileContentRefusal } from './types.js';

// ---- A repo's Code tab: its default branch, file by file (docs/API.md § Repo code) ----
//
// Read from the reader's own clone when it holds the synced commit, else from Ensemble's own clone
// cache; never stored in the database. Every read names the COMMIT
// it is for, so the SPA can cache a file forever under (repo, sha, path).

/** Paths listed at most. Past it the list is cut and `truncated` is true. */
export const REPO_CODE_TREE_MAX_FILES = 50_000;

/**
 * GET /api/repos/:id/code/tree — every file on the repo's default branch.
 *
 * `preparing`: Ensemble is copying the repository (a first copy of a large repository can take
 * minutes); ask again. `failed`: the copy or the read failed, `message` says why in plain words.
 */
export type RepoCodeTreeResponse =
  | { status: 'preparing'; repoId: number }
  | { status: 'failed'; repoId: number; message: string }
  | {
      status: 'ready';
      repoId: number;
      /** The default branch's name, or null when the sync has not recorded it yet. */
      branch: string | null;
      /** The commit every path below belongs to. */
      sha: string;
      /** Repo-relative file paths, git's order. Folders are implied; submodules are left out. */
      files: string[];
      /** Files on the branch (`files.length` unless `truncated`). */
      total: number;
      truncated: boolean;
      /** `https://github.com/<owner>/<name>`. */
      githubUrl: string;
      /** `local`: read from the reader's own clone (its commits, never its working tree). `cache`: Ensemble's copy. */
      source: 'local' | 'cache';
      /** The reader's clone folder when `source` is `local`, else null. */
      localPath: string | null;
    };

/** GET /api/repos/:id/code/file?path=&sha= — one file's text at that commit. */
export interface RepoCodeFileResponse {
  path: string;
  sha: string;
  /** The file's lines (no phantom last line, `\r` stripped), or null when refused. */
  lines: string[] | null;
  refused: PrFileContentRefusal | null;
  /** The file's size in bytes, when known. */
  bytes: number | null;
}
