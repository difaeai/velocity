/**
 * Reporting something Vexa wrote.
 *
 * One sheet, opened from wherever the thing was seen, so the entry point is
 * always next to the content rather than buried in a settings screen. It sends
 * to `reportContent` and shows the team's own answer back, which is the
 * confirmation the person is owed.
 */
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { call } from '../api';
import { useDb } from '../store';
import { Btn, Field, Sheet } from './kit';
import { C } from '../theme';

/** What the sheet offers, in this order. The values are the server's enum. */
const REASONS: Array<{ key: string; label: string }> = [
  { key: 'sexual', label: 'Sexual or explicit' },
  { key: 'hate', label: 'Hateful or abusive' },
  { key: 'violence', label: 'Violent or dangerous' },
  { key: 'harassment', label: 'Targets a real person' },
  { key: 'copyright', label: 'Not ours to use' },
  { key: 'false', label: 'Untrue about my business' },
  { key: 'other', label: 'Something else' },
];

export type ReportTarget = {
  where: 'chat' | 'post' | 'reel' | 'picture' | 'message' | 'other';
  ref?: string;
  /** The text complained of, sent with the report so the team sees what was seen. */
  quote?: string;
};

export default function Report({ target, onClose }: { target: ReportTarget | null; onClose: () => void }) {
  const { account } = useDb();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  const close = () => {
    setReason(''); setNote(''); setDone(''); setError('');
    onClose();
  };

  async function send() {
    if (!account || !reason || busy) return;
    setBusy(true); setError('');
    try {
      const answer = await call<{ told: string }>('reportContent', {
        where: target?.where ?? 'other',
        ref: target?.ref,
        reason,
        note: note.trim() || undefined,
        quote: target?.quote?.slice(0, 4000),
      }, account);
      setDone(answer.told);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The report did not send. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!target} onClose={close} title="Report this">
      {done ? (
        <>
          <Text style={st.done}>{done}</Text>
          <Btn label="Close" onPress={close} />
        </>
      ) : (
        <>
          <Text style={st.lede}>Tell us what is wrong with it. A person on our team reads every report.</Text>
          {REASONS.map((r) => (
            <Btn
              key={r.key}
              small
              kind={reason === r.key ? 'primary' : 'ghost'}
              label={r.label}
              onPress={() => setReason(r.key)}
            />
          ))}
          <Field
            label="ANYTHING ELSE (OPTIONAL)"
            multiline
            value={note}
            locked={busy}
            onChangeText={(v) => setNote(v.slice(0, 2000))}
            placeholder="What happened, in your own words"
          />
          {error ? <Text accessibilityRole="alert" style={st.err}>{error}</Text> : null}
          <Btn label={busy ? 'Sending…' : 'Send the report'} busy={busy} disabled={!reason} onPress={() => void send()} />
          <Btn kind="ghost" label="Never mind" onPress={close} />
        </>
      )}
    </Sheet>
  );
}

const st = {
  lede: { color: C.textDim, fontSize: 12.5, lineHeight: 18, marginBottom: 6 },
  done: { color: C.text, fontSize: 13.5, lineHeight: 20, marginBottom: 10 },
  err: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700' as const, lineHeight: 18 },
};
