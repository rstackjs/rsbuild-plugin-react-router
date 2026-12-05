import type { TransformDescriptor, TransformHandler } from '@rsbuild/core';
import { describe, expect, it, rstest } from '@rstest/core';
import { resolve } from 'pathe';
import { registerBuildOutputTransforms } from '../src/build-output-transforms';
import { getExportNames } from '../src/export-utils';
import { createReactRouterPerformanceProfiler } from '../src/performance';
import { executeRouteTransformTask } from '../src/route-transform-tasks';

type TransformRegistration = {
  descriptor: TransformDescriptor;
  handler: TransformHandler;
};

const createTransformHarness = () => {
  const transforms: TransformRegistration[] = [];

  return {
    api: {
      processAssets: rstest.fn(),
      transform(descriptor: TransformDescriptor, handler: TransformHandler) {
        transforms.push({ descriptor, handler });
      },
    },
    transforms,
  };
};

const createBaseOptions = (
  transforms: ReturnType<typeof createTransformHarness>,
  useRouteModuleTransformApi = true
) => {
  const appDirectory = resolve('/project/app');
  const routePath = resolve(appDirectory, 'routes/page.tsx');

  return {
    api: transforms.api as never,
    resolvedServerOutput: 'module' as const,
    performanceProfiler: createReactRouterPerformanceProfiler({
      enabled: false,
      log: rstest.fn(),
    }),
    outputClientPath: resolve('/project/build/client'),
    serverManifestStampPath: resolve('package.json'),
    getLatestServerManifest: () => null,
    getLatestServerManifestByBundleId: () => undefined,
    routes: {
      page: { id: 'page', file: 'routes/page.tsx', path: 'page' },
    },
    pluginOptions: {},
    getClientStats: () => undefined,
    appDirectory,
    getAssetPrefix: () => '/',
    routeChunkOptions: { isBuild: true },
    routeTransformRunner: rstest.fn(async task => ({
      code: `${task.kind}:${task.code}`,
    })),
    routeByFilePath: new Map([[routePath, { id: 'page', file: 'routes/page.tsx' }]]),
    routeChunkConfig: {
      splitRouteModules: true,
      appDirectory,
      rootRouteFile: 'root.tsx',
    },
    isBuild: true,
    splitRouteModules: true,
    useRouteModuleTransformApi,
    ssr: true,
    isSpaMode: false,
    rootRoutePath: resolve(appDirectory, 'root.tsx'),
    routePath,
  };
};

const createTransformArgs = (
  routePath: string,
  resourceQuery = '',
  code = 'export async function loader() {}'
) =>
  ({
    code,
    resource: `${routePath}${resourceQuery}`,
    resourcePath: routePath,
    resourceQuery,
    environment: {
      name: 'web',
      config: { output: { sourceMap: false } },
    },
  }) as never;

describe('build output transforms', () => {
  it.each([
    '/project/virtual/react-router/',
    'C:\\project\\virtual\\react-router\\',
    'C:\\project\\virtual/react-router\\',
  ])('transforms virtual server modules under %s', async directory => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness);
    const manifest = {
      version: 'all-routes',
      url: '/manifest.js',
      entry: { module: '/entry.js', imports: [], css: [] },
      routes: {},
    };
    registerBuildOutputTransforms({
      ...options,
      getLatestServerManifest: () => manifest,
      getLatestServerManifestByBundleId: id =>
        id === 'admin' ? { ...manifest, version: 'admin-routes' } : undefined,
    });

    const findTransform = (path: string) =>
      harness.transforms.find(
        ({ descriptor }) =>
          descriptor.test instanceof RegExp && descriptor.test.test(path)
      );
    expect(findTransform(directory + 'server-manifest.json')).toBeUndefined();

    for (const [file, expected] of Object.entries({
      'server-manifest.js': expect.stringContaining('all-routes'),
      'server-manifest-admin.js': expect.stringContaining('admin-routes'),
      'server-build-admin.js': 'original',
    })) {
      const path = directory + file;
      const addDependency = rstest.fn();
      const args = Object.assign(createTransformArgs(path, '?test', 'original'), {
        environment: { name: 'node' },
        addDependency,
      });
      expect(await findTransform(path)?.handler(args)).toEqual({ code: expected });
      expect(addDependency).toHaveBeenCalledWith(options.serverManifestStampPath);
    }
  });

  it('uses one transform for explicit and queryless route modules', async () => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness);
    registerBuildOutputTransforms(options);
    const transforms = harness.transforms.filter(({ descriptor }) =>
      typeof descriptor.test === 'function' && descriptor.test(options.routePath)
    );
    expect(transforms).toHaveLength(1);
    const transform = transforms[0];
    const excludedQuery = (transform.descriptor.resourceQuery as {not: RegExp}).not;
    expect(excludedQuery.test('')).toBe(false);
    expect(excludedQuery.test('?react-router-route')).toBe(false);
    await transform.handler(createTransformArgs(options.routePath, '?react-router-route'));
    await transform.handler(createTransformArgs(options.routePath));
    expect(options.routeTransformRunner).toHaveBeenNthCalledWith(1, expect.objectContaining({kind: 'routeModule'}));
    expect(options.routeTransformRunner).toHaveBeenNthCalledWith(2, expect.objectContaining({kind: 'splitRouteExports'}));
  });

  it('leaves route module pruning to the parallel loader when enabled', async () => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness, false);
    registerBuildOutputTransforms(options);
    const transform = harness.transforms.find(({descriptor}) => typeof descriptor.test === 'function' && descriptor.test(options.routePath))!;
    await transform.handler(createTransformArgs(options.routePath, '?react-router-route'));
    expect(options.routeTransformRunner).not.toHaveBeenCalled();
    await transform.handler(createTransformArgs(options.routePath));
    expect(options.routeTransformRunner).toHaveBeenCalledWith(expect.objectContaining({kind: 'splitRouteExports'}));
  });

  it('captures post-loader route exports for manifest generation', async () => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness);
    const onRouteModuleAnalysis = rstest.fn();

    registerBuildOutputTransforms({
      ...options,
      onRouteModuleAnalysis,
    });

    const clientRouteTransform = harness.transforms.find(
      transform =>
        String(transform.descriptor.resourceQuery) ===
        String(/__react-router-build-client-route/)
    );
    expect(clientRouteTransform?.descriptor).toMatchObject({
      order: 'post',
    });

    await clientRouteTransform!.handler(
      createTransformArgs(
        options.routePath,
        '?__react-router-build-client-route',
        `
          export const loader = () => null;
          export default function MDXContent() { return null; }
        `
      )
    );

    expect(onRouteModuleAnalysis).toHaveBeenCalledWith(
      options.routePath,
      expect.objectContaining({
        exports: expect.arrayContaining(['loader', 'default']),
      })
    );
  });

  it('reads dev HMR enablement when route transforms run', async () => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness);
    let enabled = false;

    registerBuildOutputTransforms({
      ...options,
      isBuild: false,
      isDevHmrEnabled: () => enabled,
    });

    const routeModuleTransform = harness.transforms.find(
      transform =>
        typeof transform.descriptor.test === 'function' &&
        transform.descriptor.test(options.routePath)
    );

    await routeModuleTransform!.handler(createTransformArgs(options.routePath));
    enabled = true;
    await routeModuleTransform!.handler(createTransformArgs(options.routePath));

    expect(options.routeTransformRunner).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ devHmr: false })
    );
    expect(options.routeTransformRunner).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ devHmr: true })
    );
  });

  it('does not match queryless route-module transforms for internal route requests', () => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness);

    registerBuildOutputTransforms(options);

    const querylessRouteModuleTransform = harness.transforms.find(
      transform =>
        transform.descriptor.order === 'post' &&
        typeof transform.descriptor.test === 'function'
    );

    expect(querylessRouteModuleTransform).toBeDefined();
    const predicate = querylessRouteModuleTransform!.descriptor.test as (
      path: string
    ) => boolean;
    expect(predicate(options.routePath)).toBe(true);
    expect(predicate(resolve(options.appDirectory, 'not-a-route.tsx'))).toBe(
      false
    );

    const resourceQuery = querylessRouteModuleTransform!.descriptor
      .resourceQuery as { not: RegExp };
    expect(resourceQuery.not.test('?__react-router-build-client-route')).toBe(
      true
    );
    expect(resourceQuery.not.test('?react-router-route')).toBe(false);
    expect(resourceQuery.not.test('?route-chunk=clientLoader')).toBe(true);
    expect(resourceQuery.not.test('')).toBe(false);
  });

  it('composes main route chunk extraction with route module transformation explicitly', async () => {
    const harness = createTransformHarness();
    const options = createBaseOptions(harness);

    registerBuildOutputTransforms(options);

    const routeChunkTransform = harness.transforms.find(
      transform => String(transform.descriptor.resourceQuery) === String(/route-chunk=/)
    );

    await routeChunkTransform!.handler(
      createTransformArgs(options.routePath, '?route-chunk=main')
    );

    const run = options.routeTransformRunner;
    expect(run).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: 'routeChunk' })
    );
    expect(run).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: 'routeModule',
        code: 'routeChunk:export async function loader() {}',
      })
    );
  });
});

it('removes server-only code from generated browser route chunks', async () => {
  const harness = createTransformHarness();
  const options = createBaseOptions(harness);
  const routeChunkCache = new Map();
  registerBuildOutputTransforms({
    ...options,
    routeTransformRunner: task => executeRouteTransformTask(task, { routeChunkCache }),
  });
  const transform = harness.transforms.find(({ descriptor }) =>
    descriptor.resourceQuery instanceof RegExp && descriptor.resourceQuery.test('?route-chunk=main')
  )!;
  const source = `
    import { readData } from './data.server';
    export const clientLoader = () => 'client';
    export async function loader() { return readData(); }
    export async function action() { return readData(); }
    export const middleware = [() => readData()];
    export const headers = () => ({ 'Cache-Control': 'private' });
    export default function Route() { return null; }
  `;
  for (const name of ['main', 'clientLoader']) {
    const result = await transform.handler(createTransformArgs(options.routePath, `?route-chunk=${name}`, source));
    const code = (typeof result === 'object' && 'code' in result ? result.code : result).toString();
    expect(await getExportNames(code)).toEqual([name === 'main' ? 'default' : 'clientLoader']);
    expect(code).not.toContain('./data.server');
    expect(code).not.toContain('readData');
  }
});
