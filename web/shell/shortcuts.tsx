/** Every shortcut, from `?` (docs/DESIGN.md, "Keyboard"). */
import { Dialog } from '../components/dialog.js';
import { Kbd } from '../components/ui.js';
import { canChange, useClara } from '../state/context.js';
import type { ViewName } from '../state/router.js';
import { shortcutsFor } from './keys.js';

export function Shortcuts({ views }: { views: readonly ViewName[] }) {
  const clara = useClara();
  const { ui } = clara;
  return (
    <Dialog
      open={ui.shortcuts.value}
      title="Keyboard shortcuts"
      size="md"
      reading
      onClose={() => {
        ui.shortcuts.value = false;
      }}
    >
      <p class="dialog-text">Single keys work when no text field has the keyboard.</p>
      <dl class="shortcuts">
        {shortcutsFor(views, canChange(clara)).map((shortcut) => (
          <div class="shortcut" key={shortcut.does}>
            <dt class="shortcut-keys">
              {shortcut.keys.map((combo, index) => (
                <span key={combo.join('+')} class="shortcut-combo">
                  {index === 0 ? null : <span class="shortcut-or">or</span>}
                  {combo.map((key, at) => (
                    <span key={key}>
                      {at === 0 ? null : (
                        <span class="shortcut-then">{combo[0] === 'g' ? 'then' : '+'}</span>
                      )}
                      <Kbd>{key}</Kbd>
                    </span>
                  ))}
                </span>
              ))}
            </dt>
            <dd class="shortcut-does">{shortcut.does}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
