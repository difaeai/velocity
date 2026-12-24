import { Alert, Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

/**
 * Open one of Velocity's own web pages.
 *
 * Everything an agent does now has a screen in this app, so this is down to the
 * three things a browser is genuinely needed for: granting another company
 * permission (Meta, Google, TikTok all insist their own consent screen is the
 * one you see), a file that has to be dropped from a computer, and the public
 * pages — terms, privacy, support.
 */
export function openVexa(path: string) {
  void Linking.openURL('https://velocityrides.app' + path).catch(() =>
    Alert.alert('Could not open the page', 'Check your browser and try again.'),
  );
}

/**
 * Connect a platform without leaving Vexa.
 *
 * The sign-in runs in the system auth sheet — `SFSafariViewController` on iOS,
 * a Chrome Custom Tab on Android — over our own `velocityrides.app` connect
 * page. That matters twice over. Google refuses OAuth inside an embedded
 * WebView (`disallowed_useragent`), and the sheet keeps the OAuth client, the
 * redirect URI and TikTok's "Web" platform tick exactly as the three platforms
 * already approved them, so none of this is resubmitted anywhere. A native
 * OAuth client under our own bundle id would send TikTok's app back through a
 * new review with a new demo video filmed on the phone.
 *
 * `?app=<platform>` tells that page it is inside the sheet: the moment that
 * account lands it sends the tab to `vexa://connected`, which closes the sheet
 * and returns here. Pass no platform to open the page for a look around — the
 * sheet then waits for its own Done button. Resolves when the sheet closes,
 * however it closed.
 */
export async function connectInVexa(platform: string | null, hash = ''): Promise<void> {
  const mark = platform ? `?app=${encodeURIComponent(platform)}` : '';
  const url = `https://velocityrides.app/dashboard/social/accounts${mark}${hash}`;
  try {
    await WebBrowser.openAuthSessionAsync(url, 'vexa://connected');
  } catch {
    Alert.alert('Could not open the sign-in', 'Check your connection and try again.');
  }
}
