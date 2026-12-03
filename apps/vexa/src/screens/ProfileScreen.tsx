import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Avatar from '../components/Avatar';
import Glass from '../components/Glass';
import {
  CapIcon,
  CardIcon,
  ChevronRight,
  GlobeIcon,
  LogoutIcon,
  PencilIcon,
  PlugIcon,
  ShieldIcon,
  SparkleIcon,
  TrashIcon,
} from '../components/Icons';
import {
  Btn,
  Confirm,
  Field,
  IconBtn,
  Lede,
  Page,
  Row,
  SectionTitle,
  Sheet,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import { openVexa } from './LiveDesk';
import { call, signIn } from '../api';
import { refresh } from '../money';
import { useWork } from '../net';
import { APP_VERSION, OWNER, useDb } from '../store';
import { C, R } from '../theme';

const FIGURE = require('../../assets/vexa.png');

export default function ProfileScreen({
  onOpen,
  onLogout,
}: {
  onOpen?: (title: string) => void;
  onLogout?: () => void;
}) {
  const data = useDb();
  const saving = useWork();
  const [toast, say] = useToast();

  // The brief, as the server keeps it: name, what, audience, market, language.
  const [biz, setBiz] = useState(false);
  const [name, setName] = useState(data.me.business);
  const [trade, setTrade] = useState(data.me.trade);
  const [city, setCity] = useState(data.me.city);
  const [about, setAbout] = useState(data.me.about);
  const [hours, setHours] = useState(data.me.voice);
  const [site, setSite] = useState(data.workspace?.brand?.website ?? '');
  const [bizFault, setBizFault] = useState('');

  const [bye, setBye] = useState(false);
  const [wipe, setWipe] = useState(false);
  const [password, setPassword] = useState('');
  const [deleteError, setDeleteError] = useState('');

  return (
    <>
      <Page bottom={26}>
        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit>
            <View style={st.head}>
              <Image source={FIGURE} style={st.figure} resizeMode="contain" />
              <Avatar size={64} />
              <View style={{ flex: 1 }}>
                <Text style={st.name}>{data.me.name}</Text>
                <Text style={st.email}>{data.me.email}</Text>
                <View style={st.tagRow}>
                  <Tag text={data.me.plan ? `Vexa ${data.me.plan}` : 'Vexa'} tone="lime" />
                </View>
              </View>

            </View>
          </Glass>
        </Stagger>

        <SectionTitle text="YOUR BUSINESS" right={<IconBtn size={30} onPress={() => setBiz(true)}><PencilIcon size={14} /></IconBtn>} />
        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.lg}>
            <View style={st.biz}>
              <View style={st.bizHead}>
                <View style={st.logo}>
                  <SparkleIcon size={20} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.bizName}>{data.me.business}</Text>
                  <Text style={st.bizSub}>
                    {data.me.trade} · {data.me.city}
                  </Text>
                </View>
              </View>
              <Text style={st.bizAbout}>{data.me.about}</Text>

            </View>
          </Glass>
        </Stagger>

        <SectionTitle text="HOW SHE SOUNDS" />
        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.lg} onPress={() => onOpen?.('Make me Learn')}>
            <View style={st.voice}>
              <CapIcon size={20} />
              <View style={{ flex: 1 }}>
                <Text style={st.voiceText}>{data.me.voice}</Text>
                <Text style={st.voiceLink}>Teach her more in Make me Learn</Text>
              </View>
              <ChevronRight size={18} />
            </View>
          </Glass>
        </Stagger>

        <SectionTitle text="WORKSPACE" />
        <Row icon={<ShieldIcon size={19} />} label="Approval and posting settings" right={<ChevronRight size={18} />} onPress={() => openVexa('/dashboard/social/automation')} />
        <Row icon={<SparkleIcon size={19} />} label="My chats" right={<ChevronRight size={18} />} onPress={() => onOpen?.('Ask Vexa')} />
        <SectionTitle text="ACCOUNT" />
        <Row icon={<PlugIcon size={19} />} label="Connected accounts" sub="Manage your social profiles" right={<ChevronRight size={18} />} onPress={() => onOpen?.('Connected Accounts')} index={0} />
        <Row icon={<CardIcon size={19} />} label="Billing & invoices" sub="Card, bank transfer, receipts" right={<ChevronRight size={18} />} onPress={() => onOpen?.('Billing')} index={1} />
        <Row icon={<GlobeIcon size={19} />} label="Help & support" sub="Contact Vexa support" right={<ChevronRight size={18} />} onPress={() => openVexa('/vexa/support')} index={2} />
        <Row icon={<ShieldIcon size={19} />} label="Privacy" sub="What Vexa keeps, and for how long" right={<ChevronRight size={18} />} onPress={() => openVexa('/vexa/privacy')} index={3} />
        <Row icon={<LogoutIcon size={19} />} label="Log out" right={null} onPress={() => setBye(true)} index={4} />

        <Btn label="Delete my account" kind="danger" icon={<TrashIcon size={16} />} onPress={() => { setDeleteError(''); setPassword(''); setWipe(true); }} full style={{ marginTop: 14 }} />
        <Text style={st.version}>
          Vexa v{APP_VERSION} · {OWNER}
        </Text>
      </Page>

      {/* the brief: the server's own fields, saved by studioSaveBusiness */}
      <Sheet open={biz} onClose={() => setBiz(false)} title="Your business" full>
        <Text style={st.lab}>THIS IS WHAT VEXA WORKS FROM</Text>
        <Field label="BUSINESS NAME" value={name} onChangeText={setName} />
        <Field label="WHAT YOU SELL" value={about} onChangeText={setAbout} multiline lines={3} />
        <Field label="WHO BUYS IT" value={trade} onChangeText={setTrade} placeholder="Women 20-35 in Lahore" />
        <Field label="WHERE YOU SELL" value={city} onChangeText={setCity} placeholder="Lahore, or all of Pakistan" />
        <Field label="LANGUAGE FOR POSTS" value={hours} onChangeText={setHours} placeholder="English, or English with Urdu words" />
        <Field label="WEBSITE" value={site} onChangeText={setSite} placeholder="yourbusiness.com" />
        {bizFault ? <Text style={st.fault}>{bizFault}</Text> : null}
        <Btn
          label={saving.busy ? 'Saving…' : 'Save business'}
          busy={saving.busy}
          onPress={() =>
            saving.run(async () => {
              const a = data.account;
              if (!a) return setBizFault('Sign in first.');
              if (!name.trim() || !about.trim() || !trade.trim() || !city.trim() || !hours.trim()) {
                return setBizFault('Vexa needs all five to work from: the name, what you sell, who buys it, where, and the language.');
              }
              try {
                await call('studioSaveBusiness', {
                  businessName: name.trim(),
                  what: about.trim(),
                  audience: trade.trim(),
                  market: city.trim(),
                  language: hours.trim(),
                  ...(site.trim() ? { website: site.trim() } : {}),
                }, a);
                await refresh();
                setBiz(false);
                setBizFault('');
                say('Saved — Vexa works from this');
              } catch (e) {
                setBizFault(e instanceof Error && e.message ? e.message : 'That did not save.');
              }
            })
          }
          full
        />
      </Sheet>

      <Confirm
        open={bye}
        title="Log out?"
        line="Vexa keeps working while you are away. You will need your email and password to sign back in."
        cta="Log out"
        onCancel={() => setBye(false)}
        onConfirm={() => {
          setBye(false);
          // Nothing of theirs stays behind: the token was only ever in memory.
          onLogout?.();
        }}
      />

      <Sheet open={wipe} onClose={() => { if (!saving.busy) { setWipe(false); setPassword(''); } }} title="Delete your Vexa account?">
        <Lede text="This permanently deletes your Vexa workspace, chats, uploads and connections. Financial records are retained. Posts already published on your platforms stay there. Any separate Velocity Rides access stays with you." />
        <Field label="Confirm your password" secure value={password} onChangeText={setPassword} />
        {deleteError ? <Text accessibilityRole="alert" style={st.fault}>{deleteError}</Text> : null}
        <Btn kind="danger" label={saving.busy ? 'Deleting…' : 'Permanently delete my account'} busy={saving.busy} disabled={!password} onPress={() => void saving.run(async () => {
          const a = data.account;
          if (!a) return setDeleteError('Sign in again to delete your account.');
          setDeleteError('');
          try {
            const verified = await signIn(a.email, password);
            if (verified.uid !== a.uid) throw new Error('Sign in again to confirm your identity.');
            await call('studioDeleteAccount', {}, verified);
            setPassword(''); setWipe(false); onLogout?.();
          } catch (e) {
            setDeleteError(e instanceof Error ? e.message : 'Could not finish deleting the account. Try again.');
          }
        })} />
      </Sheet>

      {toast}
    </>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 13, padding: 16, overflow: 'hidden' },
  figure: { position: 'absolute', right: -54, bottom: -40, width: 190, height: 190, opacity: 0.12 },
  name: { color: C.text, fontSize: 17, fontWeight: '900' },
  email: { color: C.textDim, fontSize: 12, marginTop: 2 },
  tagRow: { flexDirection: 'row', gap: 7, marginTop: 7 },

  biz: { padding: 15, gap: 10 },
  bizHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logo: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(120,255,140,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bizName: { color: C.text, fontSize: 15.5, fontWeight: '900' },
  bizSub: { color: C.textDim, fontSize: 11.5, marginTop: 2 },
  bizAbout: { color: C.textDim, fontSize: 12.5, lineHeight: 18 },
  bizRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  bizMeta: { color: C.textDim, fontSize: 12 },

  voice: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  voiceText: { color: C.text, fontSize: 12.5, lineHeight: 18 },
  voiceLink: { color: C.lime, fontSize: 11, fontWeight: '800', marginTop: 5 },

  helpRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, padding: 13 },
  helpTitle: { color: C.text, fontSize: 13.5, fontWeight: '800' },
  helpSub: { color: C.textDim, fontSize: 12, marginTop: 4, lineHeight: 17.5 },

  lab: { color: C.textDim, fontSize: 11.5, fontWeight: '700', marginBottom: 6, letterSpacing: 0.3 },
  version: { color: C.textFaint, fontSize: 10.5, textAlign: 'center', marginTop: 16 },
  fault: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
});
