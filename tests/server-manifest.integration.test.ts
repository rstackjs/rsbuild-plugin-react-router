import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createLogger, createRsbuild } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { expect, it } from '@rstest/core';
import { pluginReactRouter, type ServerAssetManifest } from '../src/index.js';

it('installs a server built before the browser and renders the finalized assets', async () => {
  (fs.existsSync as { mockRestore?: () => void }).mockRestore?.();
  const root = fs.mkdtempSync(join(process.cwd(), 'tests/.manifest-'));
  const server = join(root, 'node');
  const browser = join(root, 'web');
  const install = join(root, 'install');
  const config = { subResourceIntegrity: true };
  Object.assign(globalThis, { __reactRouterTestConfig: config });

  try {
    fs.cpSync('tests/fixtures/dev-runtime/app', join(server, 'app'), {
      recursive: true,
    });
    fs.writeFileSync(
      join(server, 'react-router.config.ts'),
      'export default ' + JSON.stringify(config)
    );
    fs.writeFileSync(
      join(server, 'app/root.tsx'),
      `
      import { Links, Outlet, Scripts } from 'react-router';
      import './site.css';
      export default function Root() {
        return <html><head><Links /></head><body><Outlet /><Scripts /></body></html>;
      }
    `
    );
    fs.writeFileSync(join(server, 'app/site.css'), 'body { color: blue }');
    fs.appendFileSync(
      join(server, 'app/routes/index.tsx'),
      'export function loader(){return null}'
    );
    fs.cpSync(server, browser, { recursive: true });
    fs.writeFileSync(
      join(server, 'load.ts'),
      `
      import { readFileSync } from 'node:fs';
      import type { LoadServerManifest } from 'rsbuild-plugin-react-router';
      declare const __webpack_base_uri__: string;
      const load: LoadServerManifest = ({ routes, publicPath }) => {
        const file = new URL('../assets.json', __webpack_base_uri__);
        const assets: ReturnType<LoadServerManifest> = JSON.parse(readFileSync(file, 'utf8'));
        if (!assets.url.startsWith(publicPath) ||
            assets.routes['routes/index']?.hasLoader !== !!routes['routes/index']?.module.loader) {
          throw new Error('Incompatible manifest');
        }
        return assets;
      };
      export default load;
    `
    );

    const build = async (cwd: string, environment: string) => {
      const rsbuild = await createRsbuild({
        cwd,
        environment: [environment],
        rsbuildConfig: {
          root: cwd,
          customLogger: createLogger({ level: 'silent' }),
          output: { assetPrefix: '/assets/' },
          plugins: [
            pluginReactRouter({
              typegen: false,
              serverManifest: {
                module: '.\\load.ts',
                async emit(manifest, { buildDirectory }) {
                  await fs.promises.writeFile(
                    join(buildDirectory, 'assets.json'),
                    JSON.stringify(manifest)
                  );
                },
              },
            }),
            pluginReact(),
          ],
        },
      });
      await (await rsbuild.build()).close();
    };

    await build(server, 'node');
    expect(fs.existsSync(join(server, 'build/assets.json'))).toBe(false);
    await build(browser, 'web');
    fs.cpSync(join(browser, 'build'), install, { recursive: true });
    fs.cpSync(join(server, 'build'), install, { recursive: true });

    const manifest: ServerAssetManifest = JSON.parse(
      fs.readFileSync(join(install, 'assets.json'), 'utf8')
    );
    const file = (url: string) =>
      join(install, 'client', url.slice('/assets/'.length));
    const window: { __reactRouterManifest?: unknown } = {};
    runInNewContext(fs.readFileSync(file(manifest.url), 'utf8'), { window });
    const browserAssets = window.__reactRouterManifest;
    const { sri, ...assets } = manifest;
    expect(JSON.parse(JSON.stringify(browserAssets))).toEqual(assets);
    const entry = assets.entry.module;
    const digest =
      'sha384-' +
      createHash('sha384')
        .update(fs.readFileSync(file(entry)))
        .digest('base64');
    expect(sri).toMatchObject({ [entry]: digest });
    const css = assets.routes.root.css[0];
    expect(fs.existsSync(file(css))).toBe(true);

    const render = () =>
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import { createRequestHandler } from 'react-router';
      process.chdir('client');
      const build = await import('./server/index.js');
      const response = await createRequestHandler(build, 'production')(new Request('http://localhost/'));
      if (response.status !== 200) throw new Error(await response.text());
      console.log(await response.text());
    `,
        ],
        { cwd: install, encoding: 'utf8', stdio: 'pipe' }
      );
    const html = render();
    for (const expected of ['fixture', entry, css, assets.version, digest]) {
      expect(html).toContain(expected);
    }
    manifest.routes['routes/index'].hasLoader = false;
    fs.writeFileSync(join(install, 'assets.json'), JSON.stringify(manifest));
    expect(render).toThrow('Incompatible manifest');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
