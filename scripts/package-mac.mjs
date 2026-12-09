import { packager } from '@electron/packager';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const arch = process.argv[2] ?? process.arch;
if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(arch)) {
  throw new Error('Run on macOS with an arm64 or x64 target.');
}

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist', 'macos');
const { version, devDependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const appResources = /^\/(?:desktop|public|server|node_modules)(?:\/|$)/;
const [appDirectory] = await packager({
  dir: root,
  name: 'Groovebox',
  appBundleId: 'app.groovebox.player',
  appVersion: version,
  electronVersion: devDependencies.electron,
  platform: 'darwin',
  arch,
  // Keep intermediate app bundles out of Finder/Spotlight application discovery.
  out: join(output, '.build.noindex'),
  overwrite: true,
  // The SMB provider launches its Python worker directly from the server folder.
  asar: false,
  icon: join(root, 'desktop', 'Groovebox.icns'),
  ignore: path => path !== '' && path !== '/package.json' &&
    (!appResources.test(path) || path.split('/').some(part => part.startsWith('.'))),
});

const appPath = join(appDirectory, 'Groovebox.app');
await run('codesign', ['--force', '--deep', '--sign', '-', appPath]);
await run('codesign', ['--verify', '--deep', '--strict', appPath]);

const staging = await mkdtemp(join(tmpdir(), 'groovebox-dmg-'));
const image = join(output, `Groovebox-${version}-macOS-${arch}.dmg`);
const draft = join(output, `.groovebox-${process.pid}.dmg`);
try {
  await run('ditto', [appPath, join(staging, 'Groovebox.app')]);
  await symlink('/Applications', join(staging, 'Applications'));
  await run('hdiutil', ['create', '-srcfolder', staging, '-volname', 'Groovebox', '-format', 'UDZO', draft]);
  await rename(draft, image);
  console.log(image);
} finally {
  await rm(staging, { recursive: true, force: true });
  await rm(draft, { force: true });
}
