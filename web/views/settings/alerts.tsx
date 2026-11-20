/**
 * The switch for browser notifications (SPEC D14), in a chunk of its own so the settings page
 * does not carry it on the first load. It belongs to this browser, not the board: it is kept
 * in local storage and changes nothing in the repository, so an agent's page shows it too. The
 * browser asks for permission only when a person turns it on, never before.
 */
import { useState } from 'preact/hooks';
import { alertsOn, follow, keepAlerts, unfollow } from '../../lib/alerts.js';
import type { Clara } from '../../state/context.js';
import { Section } from './parts.js';

function kept(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Whether this browser can show notifications, and lets this page ask. */
function supported(): boolean {
  return typeof Notification !== 'undefined' && window.isSecureContext;
}

export function BrowserAlerts({ clara }: { clara: Clara }) {
  const [on, setOn] = useState(
    () => supported() && Notification.permission === 'granted' && alertsOn(kept()),
  );
  const [asking, setAsking] = useState(false);

  const turn = async (box: HTMLInputElement) => {
    if (!box.checked) {
      keepAlerts(kept(), false);
      unfollow();
      setOn(false);
      return;
    }
    setAsking(true);
    const answer = await Notification.requestPermission().catch(() => 'denied' as const);
    setAsking(false);
    if (answer !== 'granted') {
      // The page draws it off already, so it would not draw it again: the box is set by hand.
      box.checked = false;
      clara.store.notify({
        tone: 'info',
        message:
          'The browser did not allow notifications. Allow them for this page in its site settings, then turn them on again.',
      });
      return;
    }
    keepAlerts(kept(), true);
    follow(clara);
    setOn(true);
  };

  return (
    <Section
      id="settings-alerts"
      title="Browser notifications"
      intro="This browser's own setting, not the board's. Webhooks to a chat are set in .clara/config.json, under notify."
    >
      {supported() ? (
        <label class="settings-choice">
          <input
            type="checkbox"
            checked={on}
            disabled={asking}
            onChange={(event) => void turn(event.currentTarget)}
          />
          <span class="settings-choice-text">
            <span class="settings-choice-title">Notify me while this tab is hidden</span>
            <span class="settings-choice-help">
              When a ticket is blocked on a question, work waits for your review, or a comment
              mentions you. The browser asks first.
            </span>
          </span>
        </label>
      ) : (
        <p class="settings-note">
          This browser cannot show notifications from this page. It can over https, or from
          127.0.0.1 or localhost.
        </p>
      )}
    </Section>
  );
}
