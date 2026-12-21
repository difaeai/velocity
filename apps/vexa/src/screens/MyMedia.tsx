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

import { call, deleteFile, uploadFile } from '../api';
import Glass from '../components/Glass';
import { ImageIcon, MicIcon, PlayIcon, TrashIcon } from '../components/Icons';
import { Btn, Empty, Field, IconBtn, Lede, Page, SectionTitle, SkeletonList, Tag, useToast } from '../components/kit';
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

  const [media, setMedia] = useState<MyMedia | null>(null);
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

  /** Pictures or videos out of the camera roll, straight into the library. */
  async function pick(kind: 'photo' | 'clip') {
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
        await uploadFile(
          {
            storagePath: at(folder, safeName(kind, asset.uri)),
            uri: asset.uri,
            contentType: asset.mimeType || (kind === 'photo' ? 'image/jpeg' : 'video/mp4'),
          },
          account,
        );
      }
      say(kind === 'photo' ? 'Your pictures are with the team' : 'Your video is with the team');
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
        <Lede text="Your own pictures, videos and voice. Give them once and every piece the team makes after that uses them — your videos open each reel, your pictures sit behind the words when there is no footage, and a line you have recorded is read in your voice instead of a machine's." />

        {!media ? (
          <SkeletonList rows={3} />
        ) : (
          <>
            <SectionTitle text="YOUR PICTURES" right={<Tag text={`${media.photos.length}`} tone="lime" />} />
            <Lede text="Photographs of you, your work, your shop, your customers. They go behind the words of any piece that found no footage." />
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
            <Lede text="Clips from your phone — 5 to 15 seconds each work best, and a longer raw video is fine too. Every reel cuts to one clip per line, taking yours first, in the style your Research Team measured from the short videos actually travelling in your market." />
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

            {error ? <Text style={st.err}>{error}</Text> : null}
          </>
        )}
      </Page>
      {toast}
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
