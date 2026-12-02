export const PORTAL_SYNC_CHANNEL = "campuspulse-portal-sync";

/**
 * Notifies other open tabs in the same browser immediately after a mutation
 * succeeds so they refresh without waiting for the next polling interval.
 */
export function notifyPortalSync(): void {
  if (typeof BroadcastChannel === "undefined") {
    return;
  }

  try {
    const channel = new BroadcastChannel(PORTAL_SYNC_CHANNEL);
    channel.postMessage({ type: "portal-sync", at: Date.now() });
    channel.close();
  } catch {
    // BroadcastChannel is best-effort; server polling covers cross-device sync.
  }
}
