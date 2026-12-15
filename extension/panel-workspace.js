// Debounced workspace snapshot: saves what the user gathered so a reopened
// panel can continue. persist.js owns the storage format and quota fitting;
// this module only adds the 400 ms debounce and the restore hook.
import { clearWorkspace, loadWorkspace, saveWorkspace } from "./persist.js";

const SAVE_DELAY_MS = 400;

export function createWorkspace({ snapshot, applySaved }) {
  let timer = null;

  const flush = () => {
    timer = null;
    const { items, draft } = snapshot();
    void saveWorkspace({ items, draft }).catch(() => {});
  };

  return {
    schedule() {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DELAY_MS);
    },
    // Best-effort synchronous trigger for pagehide, where a pending debounce would be lost.
    flush() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      flush();
    },
    async restore() {
      const saved = await loadWorkspace().catch(() => null);
      if (!saved) return false;
      applySaved(saved);
      return true;
    },
    clear() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      void clearWorkspace().catch(() => {});
    },
  };
}
