'use client';

/**
 * Where Instagram lands after a customer allows Vexa — the Instagram-only
 * connect, with no Facebook account involved anywhere.
 *
 * A route of its own rather than a second use of `/connect/instagram`, for two
 * reasons that both bite in practice:
 *
 * - The two flows spend their codes at different callables. When the popup is
 *   blocked and Instagram replaces the whole tab, the landing path is the only
 *   thing left that says which flow this was.
 * - Meta whitelists them separately. Facebook Login has its own redirect field
 *   and Instagram's Business login settings has another, so a shared string
 *   would have to be pasted in both and would still be ambiguous here.
 *
 * The page body is shared with every other connect callback; this file is only
 * the route and the name.
 */

import { ConnectCallback } from '@/components/social/connectCallback';

export default function InstagramLoginCallback() {
  return <ConnectCallback network="Instagram" />;
}
