import type { SimpleGit } from 'simple-git';

export function isCommitId(checkout: string): boolean {
  // Git accepts unambiguous abbreviations of at least four hex digits.
  return /^[a-f\d]{4,64}$/i.test(checkout);
}

/** Clone a starter or system at the requested branch, tag or commit. */
export default async function cloneRepository(
  git: SimpleGit,
  repository: string,
  destination: string,
  checkout: string | void,
): Promise<void> {
  if (checkout && isCommitId(checkout)) {
    // Preserve named checkouts such as a "2026" branch or "deadbeef" tag.
    const refs = await git.listRemote([
      '--refs',
      '--',
      repository,
      `refs/heads/${checkout}`,
      `refs/tags/${checkout}`,
    ]);
    if (!refs.trim()) {
      // --branch cannot select a commit, which may predate every ref tip.
      await git.clone(repository, destination, { '--no-checkout': null });
      await git.cwd({ path: destination }).checkout(['--detach', checkout]);
      return;
    }
  }

  await git.clone(repository, destination, {
    '--depth': 1,
    '--single-branch': null,
    // Git ignores --depth for local paths unless it uses the Git transport.
    '--no-local': null,
    ...(checkout &&
      checkout !== 'HEAD' && {
        '--branch': checkout.replace(/^refs\/(heads|tags)\//, ''),
      }),
  });
}
