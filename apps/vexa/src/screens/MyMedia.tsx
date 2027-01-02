/**
 * My media on the phone — your pictures, your videos and your voice.
 *
 * This is the one place the phone can do something the work desk cannot do as
 * well: the camera roll and the microphone are in your hand. Hand the material
 * over once and every piece the team makes after it uses it — your clips take
 * the opening of each reel, your pictures sit behind the words when there is no
 * footage, and a line you have recorded is read by you instead of a machine.
 *
 * The words a recording says are typed, not heard. The app's speech
 * recognition could have written them, but on Android it is the system's own
 * dialog (`MeetingMic`) and that hands back words without the audio — and the
 * audio is the whole point here. So `expo-audio` records, and the words are
 * typed next to it, with the keyboard's own microphone there for anyone who
 * would rather dictate them. A recording filed under the wrong line would be
 * laid under a reel saying something the voice does not, so the words are
 * checked by the person who said them.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';

import { call, deleteFile, uploadFile, type Account } from '../api';
import Glass from '../components/Glass';
import { ImageIcon, MicIcon, PlayIcon, TrashIcon } from '../components/Icons';
import { Btn, Empty, Field, IconBtn, Lede, Meter, Page, SectionTitle, SkeletonList, Tag, useToast } from '../components/kit';
import {
  canSpeakAsMe,
  downloadModels,
  forgetModels,
  forgetVoice,
  learnVoice,
  loadVoice,
  modelsReady,
  modelsToFetch,
  speakAsMe,
  type VoiceModels,
  type VoiceProfile,
} from '../myVoice';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

type OwnFile = { name: string; size: number; atMs: number };
type VoiceLine = { id: string; atMs: number; path: string; line: string; seconds: number; name: string };
type MyMedia = { photos: OwnFile[]; clips: OwnFile[]; voice: VoiceLine[]; strayVoiceFiles: number };

/** A line past this is a podcast, not a reel's voice-over. The backend refuses it too. */
const MAX_VOICE_SECONDS = 120;

/** A name the bucket and the rules both accept. */
const safeName = (kind: string, uri: string) => {
  const tail = (uri.split('/').pop() ?? '').replace(/[^\w.-]/g, '').slice(-50);
  return `${Date.now()}-${tail || `${kind}.bin`}`;
};

export default function MyMediaScreen() {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));
  const at = (folder: string, name: string) => `${base ? `${base}/` : ''}${folder}/${name}`;

  const [media, setMedia] = useKept<MyMedia | null>('media.read', null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [toast, say] = useToast();

  // The recording in hand: its file, how long it ran and what it said.
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [heard, setHeard] = useState<{ uri: string; seconds: number } | null>(null);
  const [line, setLine] = useState('');
  const [listening, setListening] = useState(false);
  const startedAt = useRef(0);

  const load = useCallback(async () => {
    if (!can || !account) return;
    try {
      setMedia(await call<MyMedia>('socialMyMedia', {}, account));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your media.');
    }
  }, [account, can]);

  useEffect(() => {
    void load();
  }, [load]);

  async function work(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy('');
    }
  }

  /**
   * Pictures or videos out of the camera roll — and then screened, before the
   * team is allowed to use any of them.
   *
   * The upload is only half of it: `socialScreenOwnMedia` reads the file back,
   * checks it, and stamps it. Nothing without that stamp is ever handed to the
   * renderer, so a file that fails is deleted and never appears in a piece.
   */
  async function pick(kind: 'photo' | 'clip') {
    const agreed = await new Promise<boolean>((resolve) => {
      Alert.alert(
        kind === 'photo' ? 'Before you add pictures' : 'Before you add a video',
        `Add only ${kind === 'photo' ? 'pictures' : 'video'} you have the right to use: your products, your workplace, your location. ${kind === 'photo' ? 'A picture with a recognisable face in it is refused, whether or not they agreed' : 'Nothing private or intimate'}. Vexa checks ${kind === 'photo' ? 'every picture' : 'the video frame by frame'} before it can be used, and deletes what does not pass.`,
        [
          { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
          { text: 'I have the rights', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!agreed) return;

    const granted = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!granted.granted) {
      setError('Vexa needs permission to read your gallery. Allow photos for Vexa in your phone’s settings.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: kind === 'photo' ? ['images'] : ['videos'],
      allowsMultipleSelection: kind === 'photo',
      selectionLimit: kind === 'photo' ? 10 : 1,
      quality: 0.9,
    });
    if (picked.canceled || !picked.assets?.length) return;

    await work(kind, async () => {
      if (!account) return;
      const folder = kind === 'photo' ? 'socialPhotos' : 'socialClips';
      // The rules refuse a bigger one with an error nobody could read.
      const cap = (kind === 'photo' ? 25 : 60) * 1024 * 1024;
      for (const asset of picked.assets) {
        if ((asset.fileSize ?? 0) > cap) {
          throw new Error(`One of those is over ${cap / 1024 / 1024} MB. Pick a shorter one.`);
        }
        // One name, used for the upload and for the screening that follows it.
        const name = safeName(kind, asset.uri);
        await uploadFile(
          {
            storagePath: at(folder, name),
            uri: asset.uri,
            contentType: asset.mimeType || (kind === 'photo' ? 'image/jpeg' : 'video/mp4'),
          },
          account,
        );
        await call('socialScreenOwnMedia', { kind, name, consentConfirmed: true }, account);
      }
      say(kind === 'photo' ? 'Checked, and with the team' : 'Checked, and with the team');
    });
  }

  async function listen() {
    const granted = await requestRecordingPermissionsAsync();
    if (!granted.granted) {
      setError('Vexa needs the microphone to record your voice. Allow it in your phone’s settings.');
      return;
    }
    try {
      // iOS will not record at all until the session says it may.
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      setError('');
      setHeard(null);
      setLine('');
      startedAt.current = Date.now();
      recorder.record();
      setListening(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The microphone could not be started.');
    }
  }

  async function stop() {
    setListening(false);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error('Nothing was recorded. Try again.');
      // The recorder's own clock is reset by stop on some platforms, so the
      // length is taken from the wall clock, which cannot be.
      const ran = (Date.now() - startedAt.current) / 1000;
      setHeard({ uri, seconds: Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(ran * 10) / 10)) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The recording did not finish.');
    }
  }

  const saveLine = () =>
    work('voice', async () => {
      if (!account || !heard) return;
      const name = safeName('voice', heard.uri);
      const storagePath = at('socialVoice', name);
      // HIGH_QUALITY records AAC in an MP4 container on both platforms.
      await uploadFile({ storagePath, uri: heard.uri, contentType: 'audio/mp4' }, account);
      await call('socialAddVoiceLine', { storagePath, line: line.trim(), seconds: heard.seconds, name }, account);
      setHeard(null);
      setLine('');
      say('Saved — Vexa will use your voice for this line');
    });

  const removeFile = (kind: 'photo' | 'clip', name: string) =>
    work(`${kind}-${name}`, async () => {
      if (!account) return;
      await call('socialRemoveOwnFile', { kind, name }, account);
    });

  const removeVoice = (v: VoiceLine) =>
    Alert.alert('Remove this recording?', `“${v.line}”`, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void work(`voice-${v.id}`, async () => {
            if (!account) return;
            await call('socialRemoveVoiceLine', { id: v.id }, account);
          }),
      },
    ]);

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<ImageIcon size={30} />}
          title="My media needs your workspace"
          line="Finish setting up your business in Vexa and your own pictures, videos and voice go here."
        />
      </Page>
    );
  }

  return (
    <>
      <Page>
        <Lede text="Your own pictures, videos and voice. Give them once and every piece the team makes after that uses them — your videos open each reel, your pictures sit behind the words when there is no footage, and a line you have recorded is read in your voice instead of a machine’s. Everything you add is checked before the team can use it." />

        {!media ? (
          <SkeletonList rows={3} />
        ) : (
          <>
            <SectionTitle text="YOUR PICTURES" right={<Tag text={`${media.photos.length}`} tone="lime" />} />
            <Lede text="Photographs of your products, your shop and where you work. A face is refused — not a matter of permission, the check simply will not take one — so these go behind the words of any piece that found no footage without anybody being in them." />
            {media.photos.map((f) => (
              <FileRow
                key={f.name}
                icon={<ImageIcon size={16} />}
                name={f.name}
                size={f.size}
                busy={busy === `photo-${f.name}`}
                onRemove={() => removeFile('photo', f.name)}
              />
            ))}
            <Btn
              label={busy === 'photo' ? 'Uploading…' : 'Add pictures from my gallery'}
              icon={<ImageIcon size={17} color="#0A1206" />}
              busy={busy === 'photo'}
              onPress={() => void pick('photo')}
              full
              style={{ marginTop: 10 }}
            />

            <SectionTitle text="YOUR VIDEOS" right={<Tag text={`${media.clips.length}`} tone="lime" />} />
            <Lede text="Clips from your phone — 5 to 15 seconds each work best, and a longer raw video is fine too. Every reel cuts to one clip per line, taking yours first, in the style your Research Team measured from the short videos actually travelling in your market. Each video is checked frame by frame when you add it, and is only ever cut into a reel Vexa makes — it is never posted as it stands." />
            {media.clips.map((f) => (
              <FileRow
                key={f.name}
                icon={<PlayIcon size={16} />}
                name={f.name}
                size={f.size}
                busy={busy === `clip-${f.name}`}
                onRemove={() => removeFile('clip', f.name)}
              />
            ))}
            <Btn
              label={busy === 'clip' ? 'Uploading…' : 'Add a video from my gallery'}
              icon={<PlayIcon size={17} color="#0A1206" />}
              busy={busy === 'clip'}
              onPress={() => void pick('clip')}
              full
              style={{ marginTop: 10 }}
            />

            <SectionTitle text="YOUR VOICE" right={<Tag text={`${media.voice.length}`} tone="lime" />} />
            <Lede text="Record a line the way you would say it — a hook, an offer, your sign-off. Vexa keeps each recording with the words it says, and when one fits a reel it writes those exact words so your own voice reads them. It is never put under words you did not say." />
            {media.voice.map((v) => (
              <Glass key={v.id} style={{ alignSelf: 'stretch', marginBottom: 8 }} radius={R.md}>
                <View style={st.voiceRow}>
                  <MicIcon size={16} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.voiceLine}>“{v.line}”</Text>
                    <Text style={st.voiceMeta}>{v.seconds.toFixed(1)}s</Text>
                  </View>
                  <IconBtn size={32} tone="bad" onPress={() => removeVoice(v)}>
                    <TrashIcon size={15} />
                  </IconBtn>
                </View>
              </Glass>
            ))}

            {heard ? (
              <>
                <Field
                  label="WHAT YOU SAID"
                  value={line}
                  onChangeText={(v) => setLine(v.slice(0, 600))}
                  multiline
                  lines={3}
                  placeholder="The words in your recording"
                />
                <Lede text="Type the words you just said — the keyboard's own microphone will dictate them if you would rather talk. They have to match the recording exactly, because these are the words the reel shows while your voice reads them." />
                <Btn
                  label={busy === 'voice' ? 'Saving…' : `Save this line (${heard.seconds.toFixed(1)}s)`}
                  busy={busy === 'voice'}
                  disabled={line.trim().length < 3}
                  onPress={saveLine}
                  full
                />
                <Btn kind="ghost" label="Throw it away" onPress={() => setHeard(null)} full style={{ marginTop: 8 }} />
              </>
            ) : listening ? (
              <Btn kind="danger" label="Stop recording" icon={<MicIcon size={17} />} onPress={() => void stop()} full style={{ marginTop: 10 }} />
            ) : (
              <Btn
                label="Record a line"
                icon={<MicIcon size={17} color="#0A1206" />}
                onPress={() => void listen()}
                full
                style={{ marginTop: 10 }}
              />
            )}

            <MyVoice account={account} recordings={media.voice} say={say} />

            {error ? <Text style={st.err}>{error}</Text> : null}
          </>
        )}
      </Page>
      {toast}
    </>
  );
}

/* ───────────────────────────── your voice, on your phone ───────────────────────────── */

type VoiceJob = { postId: string; line: string; readUrl: string | null; readSeconds: number; uploadPath: string; date: string; format: string };
type VoiceWork = { jobs: VoiceJob[]; folder: string; models: VoiceModels };

/**
 * Teach Vexa your voice once, then let the phone read every piece in it.
 *
 * Everything here happens on the device. The models come down once and the
 * recording never leaves the phone to be processed — only the finished read
 * goes back, and only for pieces the desk is already waiting on.
 */
function MyVoice({
  account,
  recordings,
  say,
}: {
  account: Account | null;
  recordings: VoiceLine[];
  say: (text: string) => void;
}) {
  const [work, setWork] = useState<VoiceWork | null>(null);
  const [profile, setProfile] = useState<VoiceProfile | null>(() => loadVoice());
  const [step, setStep] = useState('');
  const [pct, setPct] = useState(0);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    if (!account) return;
    try {
      setWork(await call<VoiceWork>('vexaVoiceWork', {}, account));
      setNote('');
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not reach Vexa.');
    }
  }, [account]);

  useEffect(() => {
    void load();
  }, [load]);

  const models = work?.models ?? null;
  const waiting = (work?.jobs ?? []).filter((j) => j.readUrl);
  // A piece with a line but no read yet has not been cut since your voice was
  // set up. There is nothing for the phone to repaint until the team cuts it.
  const uncut = (work?.jobs ?? []).length - waiting.length;
  const toFetch = models ? modelsToFetch(models) : 0;

  async function run(label: string, fn: () => Promise<void>) {
    if (step) return;
    setStep(label);
    setNote('');
    setPct(0);
    try {
      await fn();
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setStep('');
      setPct(0);
    }
  }

  /** Learn one recording: fetch the models if they are not here, then listen to it. */
  const learn = (rec: VoiceLine) =>
    run('learn', async () => {
      if (!account || !models) return;
      if (!modelsReady(models)) {
        setStep('download');
        await downloadModels(models, setPct);
        setStep('learn');
      }
      const ref = await call<{ url: string; seconds: number; line: string }>(
        'vexaVoiceReference',
        { id: rec.id },
        account,
      );
      setProfile(await learnVoice({ url: ref.url, line: ref.line || rec.line, seconds: ref.seconds }, models));
      say('Vexa knows your voice now');
    });

  /** Speak every piece the desk is waiting on, one at a time. */
  const speak = () =>
    run('speak', async () => {
      if (!account || !models || !profile) return;
      let made = 0;
      for (const [i, job] of waiting.entries()) {
        if (!job.readUrl) continue;
        setPct(i / waiting.length);
        const spoken = await speakAsMe(job.readUrl, profile, models);
        await uploadFile({ storagePath: job.uploadPath, uri: spoken.uri, contentType: 'audio/wav' }, account);
        // The line goes back with it: the team may have rewritten the piece while
        // the phone was speaking, and a take of the old words is refused there.
        await call(
          'vexaVoiceDone',
          { postId: job.postId, storagePath: job.uploadPath, seconds: spoken.seconds, line: job.line },
          account,
        );
        made++;
      }
      await load();
      say(made === 1 ? 'One piece now reads in your voice' : `${made} pieces now read in your voice`);
    });

  const forget = () =>
    Alert.alert('Forget your voice?', 'Vexa keeps 256 numbers, not a recording. Pieces already made keep the voice they have.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Forget it',
        style: 'destructive',
        onPress: () => {
          forgetVoice();
          if (models) forgetModels(models);
          setProfile(null);
          say('Forgotten, and the 125 MB is back');
        },
      },
    ]);

  return (
    <>
      <SectionTitle text="VEXA READS IN YOUR VOICE" right={profile ? <Tag text="ON" tone="lime" /> : undefined} />
      <Lede text="Pick one of your recordings above and your phone learns what makes your voice yours — then every reel is read in it, not by a machine. The words, the pace and the accent stay the team's; the voice becomes yours. It all happens on this phone: nothing is sent away to be made, and what is kept is 256 numbers, not a recording." />

      {!work ? (
        <SkeletonList rows={1} />
      ) : !canSpeakAsMe() ? (
        <Lede text="This phone's copy of Vexa cannot do the voice itself yet — the part that makes it is not in this build. It works on Android today and comes to iPhone in an update." />
      ) : !recordings.length ? (
        <Lede text="Record a line above first — that recording is what Vexa listens to. Ten seconds of you talking normally is enough." />
      ) : profile ? (
        <>
          <Glass style={{ alignSelf: 'stretch', marginBottom: 8 }} radius={R.md}>
            <View style={st.voiceRow}>
              <MicIcon size={16} />
              <View style={{ flex: 1 }}>
                <Text style={st.voiceLine}>Learned from “{profile.line}”</Text>
                <Text style={st.voiceMeta}>
                  {profile.seconds.toFixed(1)}s of you ·{' '}
                  {waiting.length
                    ? `${waiting.length} ${waiting.length === 1 ? 'piece is' : 'pieces are'} ready for your voice`
                    : uncut
                      ? `${uncut} ${uncut === 1 ? 'piece is' : 'pieces are'} waiting for the team to cut`
                      : 'every piece is already read in your voice'}
                </Text>
              </View>
            </View>
          </Glass>
          {step === 'speak' ? <Meter pct={pct} /> : null}
          {waiting.length ? (
            <Btn
              label={step === 'speak' ? 'Reading them…' : `Read ${waiting.length} ${waiting.length === 1 ? 'piece' : 'pieces'} in my voice`}
              icon={<MicIcon size={17} color="#0A1206" />}
              busy={step === 'speak'}
              onPress={speak}
              full
              style={{ marginTop: 10 }}
            />
          ) : null}
          {step === 'speak' ? (
            <Lede text="Keep this screen open. A minute or two of the phone's own work goes into each piece, and the team cuts the reel again as each voice arrives." />
          ) : null}
          {!waiting.length && uncut ? (
            <Lede text="The team cuts each reel with its own read first, and that read is what your phone repaints. Approve a piece or wait for the next one and it turns up here." />
          ) : null}
          <Btn kind="ghost" label="Forget my voice" onPress={forget} full style={{ marginTop: 8 }} />
        </>
      ) : (
        <>
          {step === 'download' ? (
            <>
              <Meter pct={pct} />
              <Lede text="Downloading the voice models — once only, and after that your phone needs no connection to read anything." />
            </>
          ) : toFetch ? (
            <Lede text={`Learning your voice downloads ${Math.round(toFetch / 1024 / 1024)} MB once. Use Wi-Fi for it.`} />
          ) : null}
          {recordings.map((rec) => (
            <Btn
              key={rec.id}
              kind="ghost"
              label={step ? 'Working…' : `Learn my voice from “${rec.line.slice(0, 40)}”`}
              busy={step === 'learn'}
              disabled={Boolean(step)}
              onPress={() => learn(rec)}
              full
              style={{ marginTop: 8 }}
            />
          ))}
        </>
      )}

      {note ? <Text style={st.err}>{note}</Text> : null}
    </>
  );
}

function FileRow({
  icon,
  name,
  size,
  busy,
  onRemove,
}: {
  icon: React.ReactNode;
  name: string;
  size: number;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <Glass style={{ alignSelf: 'stretch', marginBottom: 8 }} radius={R.md}>
      <View style={st.fileRow}>
        {icon}
        <View style={{ flex: 1 }}>
          <Text style={st.fileName} numberOfLines={1}>
            {name}
          </Text>
          <Text style={st.voiceMeta}>{size ? `${Math.max(1, Math.round(size / 1024 / 1024))} MB` : ''}</Text>
        </View>
        <IconBtn size={32} tone="bad" onPress={onRemove}>
          {busy ? <Text style={st.voiceMeta}>…</Text> : <TrashIcon size={15} />}
        </IconBtn>
      </View>
    </Glass>
  );
}

const st = StyleSheet.create({
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  fileName: { color: C.text, fontSize: 12.5, fontWeight: '700' },
  voiceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  voiceLine: { color: C.text, fontSize: 13, fontWeight: '700' },
  voiceMeta: { color: C.textFaint, fontSize: 11, marginTop: 2 },
  err: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginTop: 12 },
});
