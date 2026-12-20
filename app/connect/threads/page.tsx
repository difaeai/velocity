'use client';

/**
 * Where Threads lands after a customer allows Vexa.
 *
 * Its own route because Meta registers OAuth redirect URIs per app — and the
 * Threads app is a different app id from the Facebook one — and because the
 * code is spent at `adminFinishThreadsLogin`, not at either Instagram callable.
 * The page itself is the one every connect shares.
 */

import { ConnectCallback } from '@/components/social/connectCallback';

export default function ThreadsCallback() {
  return <ConnectCallback network="Threads" />;
}
