/**
 * The connect pages, seen from inside the Vexa phone app.
 *
 * The app opens this console in the system auth sheet — `SFSafariViewController`
 * on iOS, a Chrome Custom Tab on Android — rather than doing OAuth natively,
 * because that keeps the OAuth client, the redirect URI and TikTok's "Web"
 * platform tick exactly as Meta, Google and TikTok already approved them. A
 * native client under our own bundle id would send TikTok's app back through a
 * new review with a demo video filmed on the phone.
 *
 * The sheet closes when the tab navigates to the app's own scheme, so the
 * moment a connection lands we send it to `vexa://connected` and the customer
 * is back in Vexa with no web page to dismiss.
 */

const KEY = 'velocity.vexaAppSheet';

/**
 * Remember that this tab was opened by the app (`?app=<platform>`).
 *
 * Kept in `sessionStorage` because the query is lost on the way: the provider
 * sends the tab to /connect/video, which walks it back to this page bare.
 */
export function markVexaAppSheet(search: string): void {
  try {
    const app = new URLSearchParams(search).get('app');
    if (app) window.sessionStorage.setItem(KEY, app);
  } catch {
    // Blocked storage: the sheet then needs its Done button, which still works.
  }
}

/** What the app opened this tab to connect, or null in an ordinary browser. */
export function vexaAppSheetTarget(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Close the sheet, if this tab is one. A no-op in an ordinary browser. */
export function returnToVexaApp(): void {
  try {
    if (!window.sessionStorage.getItem(KEY)) return;
    window.sessionStorage.removeItem(KEY);
  } catch {
    return;
  }
  // Let the card paint "Connected" first — the sheet animates out over it, and
  // on a slow connection that frame is the only confirmation the customer gets.
  window.setTimeout(() => window.location.assign('vexa://connected'), 700);
}
