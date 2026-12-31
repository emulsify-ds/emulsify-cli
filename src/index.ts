#!/usr/bin/env node
import { program } from 'commander';
import type { ListComponentHandlerOptions } from '@emulsify-cli/handlers';
import withSession from './handlers/hofs/withSession.js';
import init from './handlers/init.js';
import systemList from './handlers/systemList.js';
import systemInstall from './handlers/systemInstall.js';
import systemCreate from './handlers/systemCreate.js';
import systemDetach from './handlers/systemDetach.js';
import componentList from './handlers/componentList.js';
import componentInstall from './handlers/componentInstall.js';
import componentCreate from './handlers/componentCreate.js';
import componentEjectTemplates from './handlers/componentEjectTemplates.js';
import { skinAdd, skinList, skinRemove, skinUse } from './handlers/skin.js';
import { extraAdd, extraList, extraRemove } from './handlers/extra.js';
import {
  colorwayAdd,
  colorwayList,
  colorwayRemove,
} from './handlers/colorway.js';
import audit from './handlers/audit.js';
import cacheClear from './handlers/cacheClear.js';
import CliError from './lib/CliError.js';
import log from './lib/log.js';
import getRootHelp from './lib/rootHelp.js';
import getTerminalColors from './lib/terminalColors.js';
import {
  cancelSession,
  getSessionFailureSummary,
  isSessionOpen,
  startSession,
} from './lib/session.js';
import { InstallInterrupted } from './util/project/installGuard.js';
import { isPromptCancelledError } from './util/prompt/index.js';
import { createRequire } from 'module';

const packageInfo = createRequire(import.meta.url)('../package.json');

// Let an active command finish even if a pipe consumer has stopped reading.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
  });
}

/**
 * Render a Commander failure as a session so it matches every other message.
 *
 * @param text error text produced by Commander, including any suggestion.
 */
function renderCommanderError(text: string): void {
  const [summary, ...hints] = text
    .split('\n')
    .map((line) => line.replace(/^error:\s*/i, '').trim())
    .filter(Boolean);

  if (!summary) {
    return;
  }

  startSession('emulsify');
  log('error', summary);

  for (const hint of hints) {
    log('info', hint);
  }

  cancelSession('Run emulsify --help for the full command list.');
}

/**
 * Close a session that ended in cancellation or failure.
 *
 * @remarks A failure that happens before any session opened prints on its own
 * and needs no closing line.
 *
 * @param message closing line shown beneath the reported failure.
 */
function closeFailedSession(message: string): void {
  if (isSessionOpen()) {
    cancelSession(message);
  }
}

// Main program commands.
program
  .name('emulsify')
  .enablePositionalOptions()
  .showSuggestionAfterError()
  .configureOutput({ outputError: renderCommanderError });

program
  .command('init [name] [path]')
  .description('Create a new Emulsify project from a starter repository')
  .option(
    '-m, --machineName <machineName>',
    'Machine-friendly project folder and config name. If omitted, this is generated from the project name.',
  )
  .option('-s, --starter <repository>', 'Starter Git repository to clone.')
  .option(
    '-c, --checkout <commit/branch/tag>',
    'Starter commit, branch, or tag to check out after clone.',
  )
  .option(
    '-p, --platform <none|drupal|wordpress>',
    'Project platform to use when auto-detection is unavailable or should be overridden.',
  )
  .option(
    '-y, --yes',
    'Accept default init values for any missing options without prompting.',
  )
  .action(withSession('emulsify init', init));

program
  .command('audit [args...]')
  .description('Run the project-installed Emulsify Core audit')
  .allowUnknownOption()
  .helpOption(false)
  .passThroughOptions()
  .action((args: string[]) => audit(args));

// System sub-commands.
const system = program
  .command('system')
  .description('List, create, install, or detach component systems');
system
  .command('list')
  .description('List built-in systems available for installation')
  .alias('ls')
  .action(withSession('emulsify system list', systemList));
system
  .command('create [name]')
  .description('Scaffold a standalone component-system repository')
  .option(
    '-d, --directory <directory>',
    'Parent directory in which to create the new system repository.',
  )
  .option(
    '-p, --platform <platform-expression>',
    'Platform compatibility expression for the first variant.',
  )
  .option('--git', 'Initialize a Git repository on branch main.')
  .option('--no-git', 'Do not initialize a Git repository.')
  .option(
    '--homepage <url>',
    'Homepage URI; overrides the generated TODO.invalid placeholder.',
  )
  .option(
    '--repository <url>',
    'Repository URI; overrides the generated TODO.invalid placeholder.',
  )
  .option(
    '-y, --yes',
    'Accept defaults for all missing system scaffold values without prompting.',
  )
  .option(
    '--dry-run',
    'Preview the system scaffold without creating files or initializing Git.',
  )
  .action(withSession('emulsify system create', systemCreate));
system
  .command('install [name]')
  .description('Install a component system or open the guided installer')
  .option(
    '-r, --repository <repository>',
    'Git repository containing the system to install. Remote URLs must end in .git; local paths are accepted.',
  )
  .option(
    '-c, --checkout <commit/branch/tag>',
    'Commit, branch, or tag to check out. Required when --repository is used.',
  )
  .option(
    '--variant <platform-expression>',
    'Exact system variant platform expression to install.',
  )
  .option('-a, --all', 'Install every component in the selected variant.')
  .option(
    '-y, --yes',
    'Accept the guided-install review or npm packages without prompting.',
  )
  .option(
    '--skip-npm',
    'Report component npm packages without installing them.',
  )
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .option(
    '--skin <name|none>',
    'Install the selected skin and its ancestors. Defaults to the system skin.',
  )
  .option(
    '--colorways <all|none|names>',
    'Install all, none, or a comma-separated list of colorways. Defaults to all.',
  )
  .option(
    '--themes <all|none|names>',
    'Legacy alias for --colorways. Use only one of these flags.',
  )
  .option(
    '--extras <all|none|names>',
    'Install all extras, none, or a comma-separated list of extra and group names. Defaults to none on first install.',
  )
  .action(withSession('emulsify system install', systemInstall));
system
  .command('detach')
  .description('Detach the configured system and keep project components')
  .option('-y, --yes', 'Detach without prompting for confirmation.')
  .action(withSession('emulsify system detach', systemDetach));

// Component sub-commands.
const component = program
  .command('component')
  .alias('components')
  .description('List, install, create, or customize components');
component
  .command('list')
  .description('List available components and mark installed ones')
  .option('--installed', 'Show only installed components in the text list.')
  .option(
    '--json',
    'Print both available and installed component names as JSON.',
  )
  .option(
    '--refresh',
    'Check the configured system remote before reusing its local cache entry.',
  )
  .alias('ls')
  .action(async (options: ListComponentHandlerOptions) => {
    // Keep the terminal session frame out of machine-readable output.
    if (options.json) {
      process.stdout.write(`${await componentList(options)}\n`);
      return;
    }
    await withSession('emulsify component list', componentList)(options);
  });
component
  .command('install [name]')
  .description('Install one component from the installed system and variant')
  .option(
    '-f, --force',
    'Reinstall existing components while preserving project changes.',
  )
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .option(
    '-y, --yes',
    'Accept the npm packages a component requires without prompting.',
  )
  .option(
    '-a, --all',
    'Install all available components instead of one named component.',
  )
  .option(
    '--dry-run',
    'Preview component installs without copying or removing files.',
  )
  .option(
    '--skip-npm',
    'Report component npm packages without installing them.',
  )
  .option(
    '--refresh',
    'Check the configured system remote before reusing its local cache entry.',
  )
  .alias('i')
  .action(withSession('emulsify component install', componentInstall));
component
  .command('create [name]')
  .option(
    '-d, --directory <directory>',
    'Variant structure name where the component should be created.',
  )
  .option(
    '-t, --type <twig|twig-sdc|react|web-component>',
    'Component implementation type to generate.',
  )
  .option(
    '--tag-name <tag-name>',
    'Custom element tag name for a Web Component.',
  )
  .option(
    '--format <default|sdc>',
    'Deprecated alias: default maps to twig and sdc maps to twig-sdc.',
  )
  .option(
    '-f, --force',
    'Replace an existing generated component without prompting.',
  )
  .option(
    '-y, --yes',
    'Compatibility alias for --force when replacing an existing component.',
  )
  .option(
    '--dry-run',
    'Preview generated component files without writing or removing files.',
  )
  .option(
    '--refresh',
    'Check the configured system remote before reusing its local cache entry.',
  )
  .alias('c')
  .description('Generate a new local component in the current project')
  .action(withSession('emulsify component create', componentCreate));
component
  .command('eject-templates [type]')
  .description('Write editable copies of the built-in component templates')
  .option('-a, --all', 'Eject templates for every supported component type.')
  .option(
    '-f, --force',
    'Replace existing template files in the selected type set.',
  )
  .option(
    '--dry-run',
    'Preview template destinations and conflicts without writing files.',
  )
  .action(
    withSession('emulsify component eject-templates', componentEjectTemplates),
  );

const skin = program
  .command('skin')
  .description('Manage skins for the installed system');
skin
  .command('list')
  .description('List installed and available skins')
  .action(withSession('emulsify skin list', skinList));
skin
  .command('use <name|none>')
  .description('Switch to an installed skin or structure only')
  .action(withSession('emulsify skin use', skinUse));
skin
  .command('add <name>')
  .description('Install a skin, its ancestors, and its assets')
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .option('-y, --yes', 'Confirm discarding the listed project changes.')
  .action(withSession('emulsify skin add', skinAdd));
skin
  .command('remove <name>')
  .description('Remove an inactive, unmodified skin')
  .action(withSession('emulsify skin remove', skinRemove));

const colorway = program
  .command('colorway')
  .alias('theme')
  .description('Manage colorways for the installed system');
colorway
  .command('list')
  .description('List installed, available, and project-managed colorways')
  .action(withSession('emulsify colorway list', colorwayList));
colorway
  .command('add <name...>')
  .description(
    'Install one or more colorways and print the rebuild instruction',
  )
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .option('-y, --yes', 'Confirm discarding the listed project changes.')
  .action(withSession('emulsify colorway add', colorwayAdd));
colorway
  .command('remove [name...]')
  .description('Remove unmodified colorways and print the rebuild instruction')
  .option('--all', 'Remove all installed system colorways.')
  .action(withSession('emulsify colorway remove', colorwayRemove));

const extra = program
  .command('extra')
  .alias('extras')
  .description('Manage optional extras for the installed system');
extra
  .command('list')
  .description('List installed and available extras by group')
  .action(withSession('emulsify extra list', extraList));
extra
  .command('add <name...>')
  .description('Install extras or groups and their missing components')
  .option('-y, --yes', 'Accept npm packages and confirm --discard-changes.')
  .option('--skip-npm', 'Report required npm packages without adding them.')
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .action(withSession('emulsify extra add', extraAdd));
extra
  .command('remove [name...]')
  .description('Remove unmodified extras or groups and keep their components')
  .option('--all', 'Remove all installed extras.')
  .action(withSession('emulsify extra remove', extraRemove));

// Cache sub-commands.
const cache = program
  .command('cache')
  .description('Inspect or clear locally cached repositories');
cache
  .command('clear')
  .description('Remove all locally cached Emulsify repositories')
  .option('--dry-run', 'Report cache contents without removing files.')
  .action(withSession('emulsify cache clear', cacheClear));

// The version is a value scripts read, so it is printed as one plain line.
program.version(packageInfo.version, '-V, --version', 'Print the CLI version');

const rootHelpRequested =
  process.argv.length <= 2 ||
  (process.argv.length === 3 &&
    ['--help', '-h', 'help'].includes(process.argv[2]));

if (rootHelpRequested) {
  process.stdout.write(
    getRootHelp({
      colors: getTerminalColors(),
      columns:
        process.stdout.isTTY === true ? process.stdout.columns : undefined,
      description: packageInfo.description,
      productName: packageInfo.productName,
      version: packageInfo.version,
    }),
  );
  process.exit(0);
}

try {
  await program.parseAsync(process.argv);
} catch (err) {
  // Ctrl-C is an expected prompt cancellation, not a command failure. It closes
  // the session on its own line rather than being reported as an error.
  if (err instanceof InstallInterrupted) {
    closeFailedSession(err.message);
    process.exitCode = err.exitCode;
  } else if (isPromptCancelledError(err)) {
    closeFailedSession(getSessionFailureSummary(err.message));
    process.exitCode = err.exitCode;
  }
  // Expected CliError failures map their message and exitCode to the process;
  // unexpected failures still produce a message and a default non-zero exit.
  else if (err instanceof CliError) {
    log('error', err.message);
    closeFailedSession(getSessionFailureSummary());
    process.exitCode = err.exitCode;
  } else {
    const message = err instanceof Error ? err.message : String(err);
    log('error', message);
    closeFailedSession(getSessionFailureSummary());
    process.exitCode = 1;
  }
}
