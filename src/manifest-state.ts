import type { RsbuildPluginAPI, Rspack } from '@rsbuild/core';
import { PLUGIN_NAME } from './constants.js';
import type { ReactRouterManifestSnapshot } from './manifest-snapshot.js';

type ReactRouterManifestState = {
  stage(
    compilation: Rspack.Compilation,
    snapshot: ReactRouterManifestSnapshot
  ): void;
  read(): ReactRouterManifestSnapshot | null;
};

export const createReactRouterManifestState = ({
  api,
  isBuild,
  emit,
  onPublish,
}: {
  api: Pick<
    RsbuildPluginAPI,
    'onBeforeEnvironmentCompile' | 'onAfterEnvironmentCompile'
  >;
  isBuild: boolean;
  emit?: (
    assets: ReactRouterManifestSnapshot['server'],
    compilation: Rspack.Compilation
  ) => void | Promise<void>;
  onPublish: (
    compilation: Rspack.Compilation,
    snapshot: ReactRouterManifestSnapshot
  ) => void;
}): ReactRouterManifestState => {
  let latest: ReactRouterManifestSnapshot | null = null;
  const pending = new WeakMap<
    Rspack.Compilation,
    ReactRouterManifestSnapshot
  >();

  if (isBuild) {
    api.onBeforeEnvironmentCompile(({ environment }) => {
      if (environment.name === 'web') {
        // A failed web rebuild must not expose the previous build's manifest.
        // A node-only rebuild may continue using the last successful snapshot.
        latest = null;
      }
    });
  }
  api.onAfterEnvironmentCompile(async ({ environment, stats }) => {
    if (environment.name !== 'web') {
      return;
    }
    const succeeded = stats && !stats.hasErrors();
    const snapshot = succeeded ? pending.get(stats.compilation) : undefined;
    if (stats) pending.delete(stats.compilation);

    if (!snapshot || !stats) {
      if (isBuild) latest = null;
      if (succeeded && emit) {
        throw new Error(`[${PLUGIN_NAME}] Missing finalized browser manifest.`);
      }
      return;
    }
    // The snapshot shares route data with the browser view and the cache stamp.
    if (emit) await emit(structuredClone(snapshot.server), stats.compilation);
    latest = snapshot;
    onPublish(stats.compilation, snapshot);
  });

  return {
    stage(compilation, snapshot) {
      pending.set(compilation, snapshot);
    },
    read: () => latest,
  };
};
