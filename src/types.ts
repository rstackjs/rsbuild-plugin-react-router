import type { RsbuildConfig, Rspack } from '@rsbuild/core';
import type { ServerBuild } from 'react-router';
import type { ReactRouterManifestForDev } from './manifest.js';

export type Route = {
  id: string;
  parentId?: string;
  file: string;
  path?: string;
  index?: boolean;
  caseSensitive?: boolean;
  children?: Route[];
};

export type ServerAssetManifest = Omit<ReactRouterManifestForDev, 'hmr'>;

export type LoadServerManifest = (
  build: Pick<ServerBuild, 'routes' | 'publicPath'>
) => ServerBuild['assets'];

export type PluginOptions = {
  /** Load assets at server startup for independent classic SSR production builds. */
  serverManifest?: {
    /** Absolute or project-relative file that default-exports LoadServerManifest. */
    module: string;
    /** Emit the finalized asset manifest, including SRI when enabled. */
    emit: (
      manifest: ServerAssetManifest,
      context: { buildDirectory: string; compilation: Rspack.Compilation }
    ) => void | Promise<void>;
  };

  /**
   * Generate React Router route types during development and builds.
   * Set to false when type generation is managed separately.
   * @default true
   */
  typegen?: boolean;

  /**
   * Whether to disable automatic middleware setup for custom server implementation.
   * Use this when you want to handle server setup manually.
   * @default false
   */
  customServer?: boolean;

  /**
   * The output format for server builds.
   * When omitted, React Router's `serverModuleFormat` selects the emitted
   * Rsbuild format (`"esm"` -> `"module"`, `"cjs"` -> `"commonjs"`).
   */
  serverOutput?: 'module' | 'commonjs';

  /**
   * Federation mode configuration
   */
  federation?: boolean;

  /**
   * Enable experimental React Router RSC framework mode.
   * This composes `rsbuild-plugin-rsc` with React Router's Rsbuild
   * environments. Environment names are managed by this plugin.
   * Requires `react-router >=7.18.0 || >=8.0.0`, `rsbuild-plugin-rsc`,
   * and `react-server-dom-rspack`.
   * @default false
   */
  rsc?:
    | boolean
    | {
        layers?: {
          rsc?: Rspack.RuleSetCondition;
          ssr?: Rspack.RuleSetCondition;
        };
      };

  /**
   * Rsbuild dev-only browser lazy compilation behavior.
   * Server dynamic imports still compile eagerly.
   *
   * React Router's browser manifest remains eager so initial dev requests can
   * discover browser assets without lazy proxy delays.
   *
   * Pass `false` to disable.
   * @default true
   */
  lazyCompilation?: NonNullable<RsbuildConfig['dev']>['lazyCompilation'];

  /**
   * Prewarm Rspack lazy-compilation proxy modules after dev compiles.
   * This depends on Rspack's generated lazy-compilation client shape and should
   * be treated as experimental.
   *
   * @default false
   */
  unstableLazyCompilationPrewarm?: boolean;

  /**
   * Emit structured React Router plugin timing logs.
   * @default false
   */
  logPerformance?: boolean;

  /**
   * Run route module transforms with Rspack's parallel loader workers.
   * Pass `true` to use Rspack's default worker count, a positive integer to set
   * the maximum worker count, or `false` to disable.
   * @default false
   */
  parallelRouteTransform?: boolean | number;

  /**
   * Called when the route graph changes during development.
   * Programmatic/custom servers can use this to recreate their Rsbuild server;
   * the CLI uses its built-in reload-server watcher when this is omitted. This
   * notification is not awaited, so it may safely close the current server.
   */
  onRouteTopologyChange?: () => void | Promise<void>;
};

export type ReactRouterRSCPluginOptions = Omit<
  PluginOptions,
  'rsc' | 'serverManifest'
> & {
  /**
   * Optional overrides forwarded to `rsbuild-plugin-rsc`.
   * Environment names are managed by this plugin.
   */
  rsc?: Exclude<NonNullable<PluginOptions['rsc']>, boolean>;
};

export type PrerenderPathsConfig =
  | boolean
  | string[]
  | ((args: {
      getStaticPaths: () => string[];
    }) => boolean | string[] | Promise<boolean | string[]>);

export type PrerenderConfigObject = {
  paths: PrerenderPathsConfig;
  concurrency?: number;
  unstable_concurrency?: number;
};

export type RouteManifestItem = Omit<Route, 'file' | 'children'> & {
  module: string;
  clientActionModule?: string;
  clientLoaderModule?: string;
  clientMiddlewareModule?: string;
  hydrateFallbackModule?: string;
  hasAction: boolean;
  hasLoader: boolean;
  hasClientAction: boolean;
  hasClientLoader: boolean;
  hasClientMiddleware: boolean;
  hasDefaultExport: boolean;
  hasErrorBoundary: boolean;
  imports: string[];
  css: string[];
};
