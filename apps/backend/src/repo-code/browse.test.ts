// The repo Code tab's pure helpers (repo-code/browse.ts). The git reads are in browse-real.test.ts.
import { describe, expect, it } from 'vitest';
import { gitReason, parseLsTree, splitFileLines } from './browse.js';

describe('gitReason', () => {
  it("gives git's last fatal line, never the command, with the credential masked", () => {
    const err = Object.assign(
      new Error('Command failed: git -c url.https://x-access-token:gho_abc@github.com/.insteadOf=… clone /home/me/.ensemble/clones/acme__api'),
      { stderr: "remote: Repository not found.\nfatal: repository 'https://x-access-token:gho_abc@github.com/acme/api.git/' not found\n" },
    );
    const said = gitReason(err);
    expect(said).toBe("Repository 'https://x-access-token:***@github.com/acme/api.git/' not found");
    expect(said).not.toContain('/home/me');
  });

  it('says only that git failed when it gave no reason', () => {
    expect(gitReason(new Error('spawn git ENOENT'))).toBe('git failed.');
  });
});

describe('parseLsTree', () => {
  it('reads mode, type, id and a path with spaces and tabs', () => {
    const out = [
      `100644 blob ${'a'.repeat(40)}\tsrc/a b.ts`,
      `160000 commit ${'b'.repeat(40)}\tvendor/x`,
      `100644 blob ${'c'.repeat(40)}\twe\tird`,
      '',
    ].join('\u0000');
    expect(parseLsTree(out)).toEqual([
      { mode: '100644', type: 'blob', oid: 'a'.repeat(40), path: 'src/a b.ts' },
      { mode: '160000', type: 'commit', oid: 'b'.repeat(40), path: 'vendor/x' },
      { mode: '100644', type: 'blob', oid: 'c'.repeat(40), path: 'we\tird' },
    ]);
  });
});

describe('splitFileLines', () => {
  it('drops the phantom last line and strips \\r', () => {
    expect(splitFileLines('a\r\nb\n')).toEqual(['a', 'b']);
    expect(splitFileLines('a')).toEqual(['a']);
    expect(splitFileLines('')).toEqual([]);
  });
});
