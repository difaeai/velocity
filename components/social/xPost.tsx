'use client';

/**
 * "Post on X" on a piece — the free way, when X is not connected.
 *
 * A desk that has connected X through Buffer never sees this: there the piece
 * posts itself, free. This is the fallback for a desk that has not, which is
 * why the queue only draws it when X is not among a post's targets.
 *
 * X charges for every post an app creates through its API ($0.015, and $0.200
 * when the post carries a link). Posting from X's own composer costs nothing.
 * The owner's call (2026-12-13): no link on an X post ever, and posting must be
 * free — so the desk never calls X's paid endpoint, and this panel hands the
 * finished piece over instead: the text ready to paste, the file ready to
 * attach, and X's composer already open with the text in it.
 *
 * Three taps, no bill. Same shape as the TikTok panel, which exists for TikTok's
 * rules rather than its prices.
 */

import { useState } from 'react';

import { colors } from '@/lib/config';
import { Button } from '@/components/ui';
import type { SocialMediaAsset, SocialPostDoc } from '@/lib/api';

/** X's own limit on a post. */
const X_LIMIT = 280;

/**
 * The caption as it should go to X: no link, inside 280 characters.
 *
 * The same rule the backend applies before a paid post (`publishX` in
 * backend/functions/src/social/platforms.ts) — change one, change both.
 */
export function captionForX(caption: string): string {
  return caption
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, X_LIMIT);
}

export function XPost({ post, assets }: { post: SocialPostDoc; assets: SocialMediaAsset[] }) {
  const [copied, setCopied] = useState(false);
  const text = captionForX(post.captions?.x || post.caption || '');
  const file = assets.find((a) => a.kind === 'video' && a.url) ?? assets.find((a) => a.kind === 'image' && a.url);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // A browser that refuses the clipboard is not worth an error: the text is
      // on screen and can be selected by hand.
    }
  }

  return (
    <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
      <div>
        <strong style={{ fontSize: 13.5 }}>Post on X — free</strong>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
          X charges for every post made through its API, so Vexa does not make it. Open X with the text already
          in it, attach the file, and press Post — X&rsquo;s own composer is free. The link stays out of the post,
          where it would cost thirteen times as much; keep it in your profile.
        </p>
      </div>

      <pre
        style={{
          margin: 0,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          font: 'inherit',
          fontSize: 13,
          background: 'rgba(0,0,0,0.2)',
          border: `1px solid ${colors.border}`,
          borderRadius: 10,
          padding: 10,
        }}
      >
        {text || 'No caption yet.'}
      </pre>
      <span style={{ fontSize: 11.5, color: colors.muted }}>
        {text.length}/{X_LIMIT} characters
      </span>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button
          onClick={() => window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}`, '_blank', 'noopener')}
          disabled={!text}
        >
          Open X with this text
        </Button>
        <Button variant="ghost" onClick={copy} disabled={!text}>
          {copied ? 'Copied ✓' : 'Copy the text'}
        </Button>
        {file?.url ? (
          <a className="fx-btn small ghost" href={file.url} download target="_blank" rel="noopener noreferrer">
            Download the {file.kind === 'video' ? 'reel' : 'picture'}
          </a>
        ) : null}
      </div>
    </div>
  );
}
