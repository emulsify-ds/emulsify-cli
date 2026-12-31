#!/usr/bin/env node
import module from 'node:module';

module.enableCompileCache();

// Let an active command finish even if a pipe consumer has stopped reading.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
  });
}

const args = process.argv.slice(2);
if (args.length === 1 && ['--version', '-V'].includes(args[0])) {
  const { version } = module.createRequire(import.meta.url)('../package.json');
  process.stdout.write(`${version}\n`);
} else if (
  !args.length ||
  (args.length === 1 && ['--help', '-h', 'help'].includes(args[0]))
) {
  const packageInfo = module.createRequire(import.meta.url)('../package.json');
  const [{ default: getRootHelp }, { default: getTerminalColors }] =
    await Promise.all([
      import('./lib/rootHelp.js'),
      import('./lib/terminalColors.js'),
    ]);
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
} else {
  await import('./program.js');
}
