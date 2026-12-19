// Announces newly earned badges once (from any screen), then marks them as seen.
import { api } from './api.js';
import { toast } from './ui.js';

let busy = null;
export function announceBadges() {
  if (busy) return busy;
  busy = (async () => {
    try {
      const b = await api.badges();
      if (!b.fresh.length) return;
      await api.markBadgesSeen();
      const f = b.fresh[0];
      toast(`${f.icon} New badge: ${f.name} — ${f.text}${b.fresh.length > 1 ? ` (+${b.fresh.length - 1} more)` : ''}`,
        { action: 'See', onAction: () => { location.hash = '#/badges'; }, ms: 8000 });
    } catch { /* not important */ } finally { setTimeout(() => { busy = null; }, 1500); }
  })();
  return busy;
}
