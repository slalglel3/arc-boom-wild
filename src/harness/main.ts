import './base.css';
import { DebugBridge } from './DebugBridge.js';
import { ObjectSandboxHost } from './ObjectSandboxHost.js';
import { ViewportGuard } from './ViewportGuard.js';

declare const __ARC_BOOM_TARGET__: 'android' | 'web';

const target: 'android' | 'web' =
  typeof __ARC_BOOM_TARGET__ !== 'undefined' ? __ARC_BOOM_TARGET__ : 'web';

const container = document.getElementById('app');
if (!container) {
  throw new Error('Arc-Boom mount element #app not found');
}

const viewportGuard = new ViewportGuard();
viewportGuard.attach();

const host = new ObjectSandboxHost(container);
const debugBridge = new DebugBridge(host, target);
debugBridge.attach();

const cleanup = (): void => {
  debugBridge.dispose();
  host.dispose();
  viewportGuard.dispose();
};

window.addEventListener('beforeunload', cleanup, { once: true });
