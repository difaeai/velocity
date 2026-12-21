import { Alert, Linking } from 'react-native';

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
