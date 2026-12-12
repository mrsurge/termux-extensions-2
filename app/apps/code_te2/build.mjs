// build.mjs — esbuild config for TE2 file editor
// Code TE2 ships one browser entrypoint. The inline Monaco editor is part of
// the host graph so its runtime cannot race a second editor bundle.
import { context, build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { buildTree } from './src/explorer/history/vscode_scm/tree/build.mjs';
import { readFileSync } from 'node:fs';
import { validateCache } from '../../../scripts/build_textmate_cache.mjs';
import { wbaRuntimeImports } from './scripts/wba-runtime-imports.mjs';
import { bunEngineBuildConfig } from './scripts/wba-bun-engine-build.mjs';

validateCache(JSON.parse(readFileSync('monaco_editor/textmate/markdown-cache.json', 'utf8')));

const isWatch = process.argv.includes('--watch');
const bunEngineConfig = await bunEngineBuildConfig('workbench_protocol_proxy/node_workbench_adapter', isWatch);

async function copyHostCss() {
  await mkdir('static/dist', { recursive: true });
  await Promise.all([
    copyFile('main_page/frontend/explorer.css', 'static/dist/explorer.css'),
    copyFile(
      'src/explorer/search/vscode_widget_vendor/media/searchview.css',
      'static/dist/explorer-search-widget.css',
    ),
  ]);
}

/** Shared browser bundle config */
const shared = {
  bundle: true,
  sourcemap: isWatch,
  minify: !isWatch,
  logLevel: 'info',
  jsx: 'transform',
  jsxFactory: 'jsx',
  jsxFragment: 'Fragment',
  external: [
    // Vendor scripts loaded separately via <script> tags
    '/static/vendor/*',
    '/static/js/file_icons.js',
  ],
};

/** Host page bundle (ES module) */
const hostConfig = {
  ...shared,
  entryPoints: ['main.ts'],
  outfile: 'static/dist/host.js',
  format: 'esm',
  plugins: [{ name: 'verified-scm-tree', setup(builder) {
    let result;
    builder.onStart(() => { result = undefined; });
    builder.onResolve({ filter: /^te2-scm-tree(?:\.css)?$/ }, args => ({ path: args.path, namespace: 'scm-tree' }));
    builder.onLoad({ filter: /.*/, namespace: 'scm-tree' }, async args => {
      result ??= buildTree();
      const output = await result;
      const css = args.path.endsWith('.css');
      const file = output.outputFiles.find(item => item.path.endsWith(css ? '.css' : '.js'));
      if (!file) throw Error('Missing verified SCM tree output');
      return { contents: file.text + (css ? '' : '\nimport "te2-scm-tree.css";'), loader: css ? 'css' : 'js' };
    });
  } }],
};

// Pure geometry only; served from the existing native-local static/js tree.
const preparationConfig = {
  ...shared,
  entryPoints: ['main_page/frontend/boot/prepare-page.ts'],
  outfile: '../../static/js/code-te2-prepare.js',
  format: 'esm',
};

/** Workbench Adapter typed helper modules (Node ESM) */
const workbenchAdapterConfig = {
  entryPoints: [
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/wire-encoding.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/value-types.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/completion-timeouts.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/rpc-ids.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/pinned-rpc-ids.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/pending-requests.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/ext-host-dispatch.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/configuration.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/client-operation-gate.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/document-content.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/management.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/extension-host.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/runtime-adapters.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/transport-session.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/client/workbench-client.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/activation-events.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/activation-runtime.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/catalog.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/activity-runtime.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/command-runtime.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/editor-navigation-runtime.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/editor-state.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/extension-storage.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/language-resolver.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/provider-registry.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/webview-reconstruction-store.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/webview-runtime.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/completions.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/completion-warmup.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/code-navigation.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/code-actions.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/diagnostics-snapshot.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/document-colors.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/hover.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/inlay-hints.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/inline-completions.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/semantic-tokens.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/structure.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/event-bridge.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/editor-socket.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-ipc.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-suggestions.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/request-dispatch.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/runtime-debug.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/server.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/stdio-protocol.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/webview-resource-response.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/error-format.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/server/runtime-io.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/workspace/document-registry.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/workspace/file-search.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/workspace/lifecycle.ts',
    'workbench_protocol_proxy/node_workbench_adapter/src/workspace/workspace-contains.ts',
  ],
  outdir: 'workbench_protocol_proxy/node_workbench_adapter/dist',
  outbase: 'workbench_protocol_proxy/node_workbench_adapter/src',
  plugins: [wbaRuntimeImports],
  bundle: false,
  sourcemap: isWatch,
  minify: !isWatch,
  logLevel: 'info',
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outExtension: { '.js': '.mjs' },
};

/** Self-contained WBA codec; installed apps do not ship the build node_modules tree. */
const workbenchAdapterCodecConfig = {
  entryPoints: [
    'workbench_protocol_proxy/node_workbench_adapter/src/protocol/messagepack-codec.ts',
  ],
  outfile: 'workbench_protocol_proxy/node_workbench_adapter/dist/protocol/messagepack-codec.mjs',
  bundle: true,
  sourcemap: isWatch,
  minify: !isWatch,
  logLevel: 'info',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2022',
  format: 'esm',
};

// The process stream decoder is not shipped to extension webview browsers.
const workbenchAdapterPipeCodecConfig = {
  ...workbenchAdapterCodecConfig,
  entryPoints: ['workbench_protocol_proxy/node_workbench_adapter/src/protocol/pipe-codec.ts'],
  outfile: 'workbench_protocol_proxy/node_workbench_adapter/dist/protocol/pipe-codec.mjs',
  bundle: false,
  platform: 'node',
  plugins: [wbaRuntimeImports],
};

// Bundle the portable implementation; the optional native addon stays external.
const workbenchAdapterServerCodecConfig = {
  ...workbenchAdapterCodecConfig,
  entryPoints: ['workbench_protocol_proxy/node_workbench_adapter/src/protocol/server-messagepack-codec.ts'],
  outfile: 'workbench_protocol_proxy/node_workbench_adapter/dist/protocol/server-messagepack-codec.mjs',
  platform: 'node',
  mainFields: ['main', 'module'],
  external: ['msgpackr-extract'],
  banner: { js: 'import { createRequire as createCodecRequire } from "node:module"; const require = createCodecRequire(import.meta.url);' },
};

if (isWatch) {
  const [hostCtx, workbenchAdapterCtx, workbenchAdapterCodecCtx, pipeCodecCtx, preparationCtx, serverCodecCtx] = await Promise.all([
    context(hostConfig),
    context(workbenchAdapterConfig),
    context(workbenchAdapterCodecConfig),
    context(workbenchAdapterPipeCodecConfig),
    context(preparationConfig),
    context(workbenchAdapterServerCodecConfig),
  ]);
  const bunEngineCtx = bunEngineConfig ? await context(bunEngineConfig) : null;
  await copyHostCss();
  await Promise.all([
    hostCtx.watch(),
    preparationCtx.watch(),
    pipeCodecCtx.watch(),
    workbenchAdapterCtx.watch(),
    workbenchAdapterCodecCtx.watch(),
    serverCodecCtx.watch(),
    ...(bunEngineCtx ? [bunEngineCtx.watch()] : []),
  ]);
  console.log('Watching for changes...');
} else {
  await Promise.all([
    build(hostConfig),
    build(preparationConfig),
    build(workbenchAdapterConfig),
    build(workbenchAdapterCodecConfig),
    build(workbenchAdapterPipeCodecConfig),
    build(workbenchAdapterServerCodecConfig),
    ...(bunEngineConfig ? [build(bunEngineConfig)] : []),
  ]);
  await copyHostCss();
}
