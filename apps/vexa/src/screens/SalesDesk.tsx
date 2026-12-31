/**
 * The sales desk, on the phone.
 *
 * The agent finds businesses, writes to each one and reads what comes back. The
 * part that needs a person is the yes: an email written for somebody real, read
 * and approved before it goes. That is what a phone is for, and it is what this
 * screen does — the same `salesLeads` the console reads and the same
 * `salesLeadAction` it calls.
 *
 * Replies get the same treatment: the agent drafts the answer, the owner reads
 * it and sends it. Nothing is ever sent from here that was not read first.
 *
 * Finding new leads, the mailbox settings and the calling agents stay on the
 * desk — a mailbox password is not something to type on a phone.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call, queryDocs, type Account } from '../api';
import Glass from '../components/Glass';
import { SendIcon, UsersIcon } from '../components/Icons';
import {
  Btn,
  Empty,
  ErrorNote,
  Field,
  Lede,
  Page,
  SectionTitle,
  Segment,
  Sheet,
  SkeletonList,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

type Lead = {
  docId: string;
  name?: string;
  city?: string;
  website?: string | null;
  email?: string | null;
  status?: string;
  title?: string;
  description?: string;
  problems?: string[];
  draft?: { subject?: string; body?: string } | null;
  reply?: { atMs?: number; text?: string; intent?: string } | null;
  replyDraft?: { subject?: string; body?: string } | null;
  createdAtMs?: number;
};

const STATUS_TONE: Record<string, 'lime' | 'green' | 'dim' | 'warn' | 'bad'> = {
  drafted: 'lime',
  replied: 'lime',
  approved: 'green',
  sent: 'green',
  won: 'green',
  failed: 'bad',
  lost: 'dim',
  skipped: 'dim',
  new: 'dim',
};

const STATUS_WORD: Record<string, string> = {
  new: 'Found',
  drafted: 'Waiting for you',
  approved: 'Approved',
  sent: 'Sent',
  replied: 'They wrote back',
  won: 'Won',
  lost: 'Lost',
  skipped: 'Skipped',
  failed: 'Did not send',
};

type Lens = 'waiting' | 'replied' | 'all';

export default function SalesDesk() {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [leads, setLeads, hadLeads] = useKept<Lead[]>('sales.leads', []);
  const [lens, setLens] = useState<Lens>('waiting');
  const [first, setFirst] = useState(!hadLeads);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Lead | null>(null);
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    try {
      const rows = await queryDocs<Lead>(base ? `${base}/salesLeads` : 'salesLeads', null, account, {
        orderBy: 'createdAtMs',
        limit: 60,
      });
      setLeads(rows);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your leads.');
    } finally {
      setFirst(false);
    }
  }, [account, base]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<UsersIcon size={30} color={C.lime} />}
          title="Sales opens with your workspace"
          line="Finish setting up your business in Vexa and the agent starts finding people to write to."
        />
      </Page>
    );
  }

  const waiting = leads.filter((l) => l.status === 'drafted');
  const replied = leads.filter((l) => Boolean(l.reply));
  const shown = lens === 'waiting' ? waiting : lens === 'replied' ? replied : leads;

  return (
    <Page>
      <Lede text="Everybody the agent found and what it wrote to them. Nothing goes out until you have read it and said yes." />

      {first ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <ErrorNote onRetry={() => void load()} line={error} />
      ) : leads.length === 0 ? (
        <Empty
          icon={<UsersIcon size={28} color={C.lime} />}
          title="No leads yet"
          line="The agent finds businesses in the trades and cities you set on the work desk, then writes to each one."
        />
      ) : (
        <>
          <Segment
            value={lens}
            onChange={setLens}
            items={[
              { key: 'waiting', label: `Waiting (${waiting.length})` },
              { key: 'replied', label: `Replied (${replied.length})` },
              { key: 'all', label: `All (${leads.length})` },
            ]}
          />

          {shown.length === 0 ? (
            <Empty
              icon={<SendIcon size={26} color={C.lime} />}
              title={lens === 'waiting' ? 'Nothing waiting' : 'Nobody has written back yet'}
              line={
                lens === 'waiting'
                  ? 'Every email the agent has written has been dealt with.'
                  : 'Replies are read out of your mailbox and the answer is drafted for you here.'
              }
            />
          ) : (
            shown.map((l, i) => (
              <Stagger key={l.docId} index={i}>
                <Glass style={st.card} onPress={() => setOpen(l)}>
                  <View style={st.head}>
                    <Text style={st.name} numberOfLines={1}>
                      {l.name ?? l.docId}
                    </Text>
                    <Tag text={STATUS_WORD[l.status ?? ''] ?? l.status ?? ''} tone={STATUS_TONE[l.status ?? ''] ?? 'dim'} />
                  </View>
                  <Text style={st.meta}>
                    {[l.city, l.title].filter(Boolean).join(' · ')}
                    {l.email ? ` · ${l.email}` : ' · no email found'}
                  </Text>
                  {l.reply?.text ? (
                    <Text style={st.quote} numberOfLines={2}>
                      “{l.reply.text}”
                    </Text>
                  ) : l.draft?.subject ? (
                    <Text style={st.body} numberOfLines={1}>
                      {l.draft.subject}
                    </Text>
                  ) : null}
                </Glass>
              </Stagger>
            ))
          )}
        </>
      )}

      {open && account ? (
        <LeadSheet
          lead={open}
          account={account}
          onClose={() => setOpen(null)}
          onDone={(line) => {
            setOpen(null);
            say(line);
            void load();
          }}
        />
      ) : null}
      {toast}
    </Page>
  );
}

function LeadSheet({
  lead,
  account,
  onClose,
  onDone,
}: {
  lead: Lead;
  account: Account;
  onClose: () => void;
  onDone: (line: string) => void;
}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(lead.draft?.subject ?? '');
  const [body, setBody] = useState(lead.draft?.body ?? '');

  async function act(
    what: string,
    action: 'approve' | 'send' | 'skip' | 'won' | 'lost' | 'edit' | 'sendReply',
    extra: Record<string, string> = {},
    line = 'Done.',
  ) {
    setBusy(what);
    setError('');
    try {
      await call('salesLeadAction', { leadId: lead.docId, action, ...extra }, account);
      onDone(line);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through.');
      setBusy('');
    }
  }

  return (
    <Sheet open onClose={onClose} title={lead.name ?? 'Lead'}>
      <Text style={st.meta}>{[lead.city, lead.title, lead.email, lead.website].filter(Boolean).join(' · ')}</Text>

      {lead.description ? (
        <>
          <SectionTitle text="WHAT THEY DO" />
          <Text style={st.body}>{lead.description}</Text>
        </>
      ) : null}
      {lead.problems?.length ? (
        <>
          <SectionTitle text="WHAT WE COULD FIX FOR THEM" />
          {lead.problems.map((p) => (
            <Text key={p} style={st.meta}>
              • {p}
            </Text>
          ))}
        </>
      ) : null}

      {lead.reply?.text ? (
        <>
          <SectionTitle text="WHAT THEY WROTE BACK" />
          <Text style={st.body}>{lead.reply.text}</Text>
        </>
      ) : null}

      {lead.replyDraft ? (
        <>
          <SectionTitle text="THE ANSWER VEXA WROTE" />
          <Text style={st.subject}>{lead.replyDraft.subject}</Text>
          <Text style={st.body}>{lead.replyDraft.body}</Text>
          {error ? <Text style={st.error}>{error}</Text> : null}
          <Btn
            label={busy === 'reply' ? 'Sending…' : 'Send this answer'}
            onPress={() => void act('reply', 'sendReply', {}, 'Answer sent.')}
            disabled={Boolean(busy)}
            full
          />
        </>
      ) : lead.draft ? (
        <>
          <SectionTitle text="THE EMAIL VEXA WROTE" />
          {editing ? (
            <>
              <Field label="Subject" value={subject} onChangeText={setSubject} />
              <Field label="The email" value={body} onChangeText={setBody} multiline lines={10} />
              <Btn
                label={busy === 'edit' ? 'Saving…' : 'Save it'}
                onPress={() => void act('edit', 'edit', { subject: subject.trim(), body: body.trim() }, 'Saved.')}
                disabled={Boolean(busy) || !subject.trim() || !body.trim()}
                full
              />
              <Btn kind="ghost" label="Never mind" onPress={() => setEditing(false)} full />
            </>
          ) : (
            <>
              <Text style={st.subject}>{lead.draft.subject}</Text>
              <Text style={st.body}>{lead.draft.body}</Text>
              {error ? <Text style={st.error}>{error}</Text> : null}
              <Btn
                label={busy === 'send' ? 'Sending…' : 'Approve and send it'}
                onPress={() => void act('send', 'send', {}, 'Sent.')}
                disabled={Boolean(busy)}
                full
              />
              <Btn kind="ghost" label="Change the words first" onPress={() => setEditing(true)} disabled={Boolean(busy)} full />
              <Btn
                kind="ghost"
                label="Skip this one"
                onPress={() => void act('skip', 'skip', {}, 'Skipped.')}
                disabled={Boolean(busy)}
                full
              />
            </>
          )}
        </>
      ) : (
        <Text style={st.meta}>Nothing written for this one yet. The agent writes to new leads on its own.</Text>
      )}

      {lead.status === 'sent' || lead.status === 'replied' ? (
        <>
          <SectionTitle text="HOW IT ENDED" />
          <Btn kind="ghost" label="They became a customer" onPress={() => void act('won', 'won', {}, 'Marked won.')} disabled={Boolean(busy)} full />
          <Btn kind="ghost" label="Nothing came of it" onPress={() => void act('lost', 'lost', {}, 'Marked lost.')} disabled={Boolean(busy)} full />
        </>
      ) : null}
    </Sheet>
  );
}

const st = StyleSheet.create({
  card: { padding: 12, borderRadius: R.lg, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: C.text, fontWeight: '700', flex: 1 },
  meta: { color: C.textDim, fontSize: 12.5, marginTop: 4, lineHeight: 19 },
  body: { color: C.text, lineHeight: 22, marginTop: 4 },
  subject: { color: C.text, fontWeight: '700', marginTop: 6, lineHeight: 20 },
  quote: { color: C.lime, fontSize: 13, marginTop: 6, lineHeight: 19 },
  error: { color: '#FF7A7A', marginTop: 10, lineHeight: 20 },
});
