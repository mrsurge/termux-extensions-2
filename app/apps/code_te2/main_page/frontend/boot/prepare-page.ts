import { initResponsiveLayout } from '../ui/layout-manager.ts';
import { loadLayoutPreferences } from '../host-resize-manager.ts';
import { codeTe2ClientRoleFromLocation, resolveCodeTe2ClientIdentity } from '../client-identity.ts';
import { layoutKey, prepareRails } from '../layout-presentation.ts';

/** Local-only preparation. Never connect an RPC lane or create document models. */
export default function preparePage(container: HTMLElement) {
  const root = container.querySelector<HTMLElement & {
    te2PreparedIdentity?: ReturnType<typeof resolveCodeTe2ClientIdentity>;
  }>('.fe-root');
  if (!root) throw new Error('Missing Code TE2 layout root');
  if (root.te2PreparedIdentity) return root.te2PreparedIdentity;
  initResponsiveLayout();
  loadLayoutPreferences();
  const role = codeTe2ClientRoleFromLocation();
  return root.te2PreparedIdentity = resolveCodeTe2ClientIdentity({ role }).then(identity => {
    if (role === 'primary') {
      const key = layoutKey(identity.clientInstanceId, root.classList.contains('layout-mobile'));
      prepareRails(root, key);
      root.dataset.te2RailsKey = key;
    }
    root.dataset.te2LayoutPrepared = '1';
    return identity;
  });
}
