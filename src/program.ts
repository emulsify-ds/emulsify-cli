import { program } from 'commander';
import type { ListComponentHandlerOptions } from '@emulsify-cli/handlers';
import withSession, {
  type SessionAction,
} from './handlers/hofs/withSession.js';
import CliError from './lib/CliError.js';
import log from './lib/log.js';
import {
  cancelSession,
  getSessionFailureSummary,
  isSessionOpen,
  startSession,
} from './lib/session.js';
import { InstallInterrupted } from './util/project/installGuard.js';
import { isPromptCancelledError } from './util/prompt/index.js';
import { createRequire } from 'node:module';

const packageInfo = createRequire(import.meta.url)('../package.json');

// Resolve the selected handler only after Commander has parsed its arguments.
function lazySession<Args extends unknown[]>(
  title: string,
  load: () => Promise<SessionAction<Args>>,
) {
  return withSession(title, async (...args: Args) => (await load())(...args));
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
  .action(
    lazySession(
      'emulsify init',
      async () => (await import('./handlers/init.js')).default,
    ),
  );

program
  .command('audit [args...]')
  .description('Run the project-installed Emulsify Core audit')
  .allowUnknownOption()
  .helpOption(false)
  .passThroughOptions()
  .action(async (args: string[]) => {
    const { default: audit } = await import('./handlers/audit.js');
    return audit(args);
  });

// System sub-commands.
const system = program
  .command('system')
  .description('List, create, install, or detach component systems');
system
  .command('list')
  .description('List built-in systems available for installation')
  .alias('ls')
  .action(
    lazySession(
      'emulsify system list',
      async () => (await import('./handlers/systemList.js')).default,
    ),
  );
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
  .action(
    lazySession(
      'emulsify system create',
      async () => (await import('./handlers/systemCreate.js')).default,
    ),
  );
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
  .action(
    lazySession(
      'emulsify system install',
      async () => (await import('./handlers/systemInstall.js')).default,
    ),
  );
system
  .command('detach')
  .description('Detach the configured system and keep project components')
  .option('-y, --yes', 'Detach without prompting for confirmation.')
  .action(
    lazySession(
      'emulsify system detach',
      async () => (await import('./handlers/systemDetach.js')).default,
    ),
  );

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
    const { default: componentList } =
      await import('./handlers/componentList.js');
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
  .action(
    lazySession(
      'emulsify component install',
      async () => (await import('./handlers/componentInstall.js')).default,
    ),
  );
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
  .action(
    lazySession(
      'emulsify component create',
      async () => (await import('./handlers/componentCreate.js')).default,
    ),
  );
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
    lazySession(
      'emulsify component eject-templates',
      async () =>
        (await import('./handlers/componentEjectTemplates.js')).default,
    ),
  );

const skin = program
  .command('skin')
  .description('Manage skins for the installed system');
skin
  .command('list')
  .description('List installed and available skins')
  .action(
    lazySession(
      'emulsify skin list',
      async () => (await import('./handlers/skin.js')).skinList,
    ),
  );
skin
  .command('use <name|none>')
  .description('Switch to an installed skin or structure only')
  .action(
    lazySession(
      'emulsify skin use',
      async () => (await import('./handlers/skin.js')).skinUse,
    ),
  );
skin
  .command('add <name>')
  .description('Install a skin, its ancestors, and its assets')
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .option('-y, --yes', 'Confirm discarding the listed project changes.')
  .action(
    lazySession(
      'emulsify skin add',
      async () => (await import('./handlers/skin.js')).skinAdd,
    ),
  );
skin
  .command('remove <name>')
  .description('Remove an inactive, unmodified skin')
  .action(
    lazySession(
      'emulsify skin remove',
      async () => (await import('./handlers/skin.js')).skinRemove,
    ),
  );

const colorway = program
  .command('colorway')
  .alias('theme')
  .description('Manage colorways for the installed system');
colorway
  .command('list')
  .description('List installed, available, and project-managed colorways')
  .action(
    lazySession(
      'emulsify colorway list',
      async () => (await import('./handlers/colorway.js')).colorwayList,
    ),
  );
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
  .action(
    lazySession(
      'emulsify colorway add',
      async () => (await import('./handlers/colorway.js')).colorwayAdd,
    ),
  );
colorway
  .command('remove [name...]')
  .description('Remove unmodified colorways and print the rebuild instruction')
  .option('--all', 'Remove all installed system colorways.')
  .action(
    lazySession(
      'emulsify colorway remove',
      async () => (await import('./handlers/colorway.js')).colorwayRemove,
    ),
  );

const extra = program
  .command('extra')
  .alias('extras')
  .description('Manage optional extras for the installed system');
extra
  .command('list')
  .description('List installed and available extras by group')
  .action(
    lazySession(
      'emulsify extra list',
      async () => (await import('./handlers/extra.js')).extraList,
    ),
  );
extra
  .command('add <name...>')
  .description('Install extras or groups and their missing components')
  .option('-y, --yes', 'Accept npm packages and confirm --discard-changes.')
  .option('--skip-npm', 'Report required npm packages without adding them.')
  .option(
    '--discard-changes',
    'Replace or delete changed project files after confirmation.',
  )
  .action(
    lazySession(
      'emulsify extra add',
      async () => (await import('./handlers/extra.js')).extraAdd,
    ),
  );
extra
  .command('remove [name...]')
  .description('Remove unmodified extras or groups and keep their components')
  .option('--all', 'Remove all installed extras.')
  .action(
    lazySession(
      'emulsify extra remove',
      async () => (await import('./handlers/extra.js')).extraRemove,
    ),
  );

// Cache sub-commands.
const cache = program
  .command('cache')
  .description('Inspect or clear locally cached repositories');
cache
  .command('clear')
  .description('Remove all locally cached Emulsify repositories')
  .option('--dry-run', 'Report cache contents without removing files.')
  .action(
    lazySession(
      'emulsify cache clear',
      async () => (await import('./handlers/cacheClear.js')).default,
    ),
  );

// The version is a value scripts read, so it is printed as one plain line.
program.version(packageInfo.version, '-V, --version', 'Print the CLI version');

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
