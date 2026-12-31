/**
 * @file Shared conventional-commit analysis options for release automation.
 */

const parserOpts = {
  breakingHeaderPattern: /^(\w+)(?:\((.*)\))?!: (.*)$/,
  noteKeywords: ['BREAKING CHANGE', 'BREAKING CHANGES', 'BREAKING'],
  notesPattern: (keywords) => new RegExp(`^(?:\\*\\s+)?(${keywords}):\\s*(.*)`),
};

const commitAnalyzerOptions = {
  preset: 'angular',
  parserOpts,
};

module.exports = {
  commitAnalyzerOptions,
  parserOpts,
};
