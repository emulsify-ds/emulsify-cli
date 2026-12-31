const {
  commitAnalyzerOptions,
  releaseNotesOptions,
} = require('./config/release-analysis.cjs');

module.exports = {
  branches: ['main'],
  repositoryUrl: 'https://github.com/emulsify-ds/emulsify-cli.git',
  plugins: [
    ['@semantic-release/commit-analyzer', commitAnalyzerOptions],
    ['./scripts/release-notes.mjs', releaseNotesOptions],
    [
      '@semantic-release/exec',
      {
        prepareCmd:
          'npm version ${nextRelease.version} --no-git-tag-version --allow-same-version',
        publishCmd: 'npm publish',
      },
    ],
    '@semantic-release/github',
  ],
};
