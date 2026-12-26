/**
 * The one destination Meta accepts and then does not deliver.
 *
 * A Google Play or App Store listing on a traffic campaign is hard error
 * 1487810, and it fails in the worst possible shape: the campaign is created
 * and reads ACTIVE while the ad under it sits PAUSED / WITH_ISSUES, so the
 * console says the money is working and nothing is being shown to anybody. It
 * cost a real run on 20 Nov 2026 before anyone noticed, and Velocity's own desk
 * still defaults its ad destination to the Play listing — so this is not a
 * hypothetical, it is the house's own configuration.
 *
 * `appStoreLink` is what stops it, before the pretest spends a model call and
 * before Meta is asked for anything. Loosening it does not break a test
 * somewhere else; it silently puts money back into ads that deliver nothing.
 */
import { describe, expect, it } from 'vitest';

import { appStoreLink } from '../adsGoals';

describe('spotting an app store destination', () => {
  it('catches a Play listing however it was pasted', () => {
    expect(appStoreLink('https://play.google.com/store/apps/details?id=com.velocityridzpk.app')).toBe('play');
    expect(appStoreLink('http://play.google.com/store/apps/details?id=x')).toBe('play');
    expect(appStoreLink('  HTTPS://PLAY.GOOGLE.COM/store/apps/details?id=x  ')).toBe('play');
    expect(appStoreLink('market://details?id=com.velocityridzpk.app')).toBe('play');
  });

  it('catches an App Store listing, old domain included', () => {
    expect(appStoreLink('https://apps.apple.com/pk/app/velocity-rides/id6810774199')).toBe('appstore');
    expect(appStoreLink('https://itunes.apple.com/app/id6810774199')).toBe('appstore');
    expect(appStoreLink('itms-apps://itunes.apple.com/app/id6810774199')).toBe('appstore');
  });

  it('lets through the addresses an ad may actually point at', () => {
    // A website, a landing page, WhatsApp — all fine, store words included:
    // a page of yours about your app is a legitimate destination, the store's
    // own listing is not.
    expect(appStoreLink('https://velocityrides.app/rides')).toBeNull();
    expect(appStoreLink('https://velocityrides.app/download/play-store')).toBeNull();
    expect(appStoreLink('https://wa.me/923165004012')).toBeNull();
    expect(appStoreLink('https://mybakery.com.pk/apple-cake')).toBeNull();
    expect(appStoreLink('')).toBeNull();
  });
});
