import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Avatar from '../components/Avatar';
import Glass from '../components/Glass';
import {
  BellIcon,
  CapIcon,
  CardIcon,
  ChevronRight,
  ClockIcon,
  GlobeIcon,
  ImageIcon,
  LogoutIcon,
  MegaphoneIcon,
  PencilIcon,
  PersonIcon,
  PhoneIcon,
  PlugIcon,
  ShieldIcon,
  SparkleIcon,
  TrashIcon,
  UsersIcon,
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
  Segment,
  Sheet,
  Stagger,
  Tag,
  ToggleRow,
  useToast,
} from '../components/kit';
import { call } from '../api';
import { forget, refresh } from '../money';
import { useAction, useWork } from '../net';
import { APP_VERSION, commit, OWNER, useDb } from '../store';
import { C, R } from '../theme';

const FIGURE = require('../../assets/vexa.png');

const TRADES = ['Clothing brand', 'Restaurant', 'Salon', 'Gym', 'Property', 'Shop'];

export default function ProfileScreen({
  onOpen,
  onLogout,
}: {
  onOpen?: (title: string) => void;
  onLogout?: () => void;
}) {
  const data = useDb();
  const save = useAction();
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

  const [who, setWho] = useState(false);
  const [myName, setMyName] = useState(data.me.name);
  const [phone, setPhone] = useState(data.me.phone);

  const [lang, setLang] = useState<'en' | 'ur'>('en');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [help, setHelp] = useState(false);
  const [bye, setBye] = useState(false);
  const [wipe, setWipe] = useState(false);

  const notify = data.me.notify;
  const flip = (k: keyof typeof notify) => (v: boolean) => {
    notify[k] = v;
    commit();
  };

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
                  <Tag text={`Vexa ${data.me.plan}`} tone="lime" />
                  <Tag text={`${data.accounts.filter((a) => a.state === 'connected').length} accounts`} tone="green" />
                </View>
              </View>
              <IconBtn size={34} onPress={() => setWho(true)}>
                <PencilIcon size={15} />
              </IconBtn>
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
              <View style={st.bizRow}>
                <ClockIcon size={15} color={C.textDim} />
                <Text style={st.bizMeta}>{data.me.hours}</Text>
              </View>
              <View style={st.bizRow}>
                <PhoneIcon size={15} color={C.textDim} />
                <Text style={st.bizMeta}>{data.me.phone}</Text>
              </View>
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

        <SectionTitle text="WHAT SHE MAY DO ON HER OWN" />
        <View style={{ gap: 8 }}>
          <ToggleRow
            icon={<SparkleIcon size={18} />}
            label="Post without asking"
            sub="Off means everything waits for your approval"
            value={data.me.autoPost}
            onChange={(v) => {
              data.me.autoPost = v;
              commit();
              say(v ? 'She posts on her own' : 'Everything waits for you');
            }}
          />
          <ToggleRow icon={<UsersIcon size={18} />} label="Answer customers" sub="Simple questions only; the rest come to you" value={notify.leads} onChange={flip('leads')} />
          <ToggleRow icon={<MegaphoneIcon size={18} />} label="Adjust ad budgets" sub="Inside the daily budget you set" value={notify.ads} onChange={flip('ads')} />
        </View>

        <SectionTitle text="TELL ME ABOUT" />
        <View style={{ gap: 8 }}>
          <ToggleRow icon={<BellIcon size={18} />} label="Posts going out" value={notify.posts} onChange={flip('posts')} />
          <ToggleRow icon={<BellIcon size={18} />} label="A weekly summary" sub="Sunday evening, one message" value={notify.weekly} onChange={flip('weekly')} />
        </View>

        <SectionTitle text="LANGUAGE" />
        <Segment
          items={[
            { key: 'en', label: 'English' },
            { key: 'ur', label: 'اردو' },
          ]}
          value={lang}
          onChange={(k) => {
            setLang(k);
            say(k === 'ur' ? 'Urdu is coming next' : 'English');
          }}
        />

        <SectionTitle text="LOOK" />
        <Segment
          items={[
            { key: 'dark', label: 'Dark' },
            { key: 'light', label: 'Light — soon' },
          ]}
          value={theme}
          onChange={(k) => {
            setTheme(k);
            if (k === 'light') say('The light theme is being drawn');
          }}
        />

        <SectionTitle text="ACCOUNT" />
        <Row icon={<PlugIcon size={19} />} label="Connected accounts" sub={`${data.accounts.filter((a) => a.state === 'connected').length} of ${data.accounts.length} live`} right={<ChevronRight size={18} />} onPress={() => onOpen?.('Connected Accounts')} index={0} />
        <Row icon={<CardIcon size={19} />} label="Billing & invoices" sub="Card, bank transfer, receipts" right={<ChevronRight size={18} />} onPress={() => onOpen?.('Billing')} index={1} />
        <Row icon={<GlobeIcon size={19} />} label="Help & support" sub="A human answers inside a day" right={<ChevronRight size={18} />} onPress={() => setHelp(true)} index={2} />
        <Row icon={<ShieldIcon size={19} />} label="Privacy" sub="What Vexa keeps, and for how long" right={<ChevronRight size={18} />} onPress={() => setHelp(true)} index={3} />
        <Row icon={<LogoutIcon size={19} />} label="Log out" right={null} onPress={() => setBye(true)} index={4} />

        <Btn label="Delete my account" kind="danger" icon={<TrashIcon size={16} />} onPress={() => setWipe(true)} full style={{ marginTop: 14 }} />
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

      {/* update me */}
      <Sheet open={who} onClose={() => setWho(false)} title="Your details">
        <Field label="NAME" value={myName} onChangeText={setMyName} />
        <Field label="PHONE" value={phone} onChangeText={setPhone} keyboard="phone-pad" />
        {/* The address the account is on: changing it is not a profile edit. */}
        <Field label="EMAIL" value={data.me.email} onChangeText={() => {}} locked />
        <Btn
          label="Save"
          onPress={() => {
            data.me.name = myName.trim() || data.me.name;
            data.me.phone = phone.trim() || data.me.phone;
            commit();
            setWho(false);
            say('Saved');
          }}
          full
        />
      </Sheet>

      <Sheet open={help} onClose={() => setHelp(false)} title="Help & privacy">
        <View style={{ gap: 12 }}>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.md}>
            <View style={st.helpRow}>
              <PhoneIcon size={18} />
              <View style={{ flex: 1 }}>
                <Text style={st.helpTitle}>Talk to a person</Text>
                <Text style={st.helpSub}>business@velocityrides.app · answered inside a day</Text>
              </View>
            </View>
          </Glass>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.md}>
            <View style={st.helpRow}>
              <ShieldIcon size={18} />
              <View style={{ flex: 1 }}>
                <Text style={st.helpTitle}>What Vexa keeps</Text>
                <Text style={st.helpSub}>
                  Your posts, your customers{'’'} messages and what you teach her. Nothing is sold, nothing trains
                  anyone else{'’'}s Vexa. Delete your account and it all goes, there and then.
                </Text>
              </View>
            </View>
          </Glass>
          <Btn label="Close" kind="ghost" onPress={() => setHelp(false)} full />
        </View>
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
          forget();
          onLogout?.();
        }}
      />

      <Confirm
        open={wipe}
        title="Delete your account?"
        line="Everything goes: your workspace, your posts, your enquiries and what she learned. It happens now, and it cannot be undone."
        cta="Delete it all"
        danger
        onCancel={() => setWipe(false)}
        onConfirm={() =>
          void saving.run(async () => {
            setWipe(false);
            const a = data.account;
            if (!a) return;
            try {
              // The server does the deleting — the workspace, the work under it
              // and the sign-in itself — and this app only stops holding them.
              await call('studioDeleteAccount', {}, a);
              forget();
              onLogout?.();
            } catch (e) {
              say(e instanceof Error && e.message ? e.message : 'That did not work. Try again.');
            }
          })
        }
      />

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
