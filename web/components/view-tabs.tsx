/**
 * Two or three ways of looking at one place, as links (D-164): the Board and its graph, a
 * project's brief and its notes, the chats and the headless runs. Each is an address of its
 * own, so a link opens the one it names and the browser's back button goes back to the other.
 */

export interface ViewTab {
  href: string;
  title: string;
  here: boolean;
}

export function ViewTabs({ label, tabs }: { label: string; tabs: readonly ViewTab[] }) {
  return (
    <nav class="view-tabs" aria-label={label}>
      <ul class="view-tabs-list">
        {tabs.map((tab) => (
          <li key={tab.href}>
            <a
              class={tab.here ? 'view-tab view-tab-here' : 'view-tab'}
              href={tab.href}
              aria-current={tab.here ? 'page' : undefined}
            >
              {tab.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
