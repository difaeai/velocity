import React, { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { Btn } from './kit';

export default function MeetingMic({
  disabled,
  label = 'Speak',
  onText,
  onError,
  onStart,
}: {
  label?: string;
  disabled: boolean;
  onText: (s: string) => void;
  onError: (s: string) => void;
  onStart: () => void;
}) {
  const [active, setActive] = useState(false);
  const stop = useRef<() => void>(() => {});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop.current();
    };
  }, []);
  async function listen() {
    if (active) {
      stop.current();
      return;
    }
    onStart();
    setActive(true);
    try {
      if (Platform.OS === 'android') {
        const { startActivityAsync, ResultCode } =
          require('expo-intent-launcher') as typeof import('expo-intent-launcher');
        const result = await startActivityAsync('android.speech.action.RECOGNIZE_SPEECH', {
          extra: {
            'android.speech.extra.LANGUAGE_MODEL': 'free_form',
            'android.speech.extra.PROMPT': 'Speak to your Vexa team',
          },
        });
        const words = (result.extra as Record<string, string[]> | undefined)?.['android.speech.extra.RESULTS']?.[0];
        if (mounted.current && result.resultCode === ResultCode.Success && words) onText(words);
        if (mounted.current) setActive(false);
        return;
      }
      const { ExpoSpeechRecognitionModule: mic } =
        require('expo-speech-recognition') as typeof import('expo-speech-recognition');
      if (!(await mic.requestPermissionsAsync()).granted)
        throw new Error('Allow microphone and speech recognition to speak.');
      if (!mounted.current) return;
      const subs = [
        mic.addListener('result', (e) => {
          if (e.isFinal && e.results[0]?.transcript && mounted.current) onText(e.results[0].transcript);
        }),
        mic.addListener('error', (e) => {
          if (mounted.current) onError(e.message);
        }),
        mic.addListener('end', () => {
          subs.forEach((s) => s.remove());
          stop.current = () => {};
          if (mounted.current) setActive(false);
        }),
      ];
      stop.current = () => mic.stop();
      try {
        mic.start({ continuous: false, interimResults: false });
      } catch (error) {
        subs.forEach((s) => s.remove());
        throw error;
      }
    } catch {
      if (mounted.current) {
        setActive(false);
        onError('Speech recognition is unavailable. Use keyboard dictation or type your message.');
      }
    }
  }
  return (
    <Btn
      label={active ? 'Finish speaking' : label}
      small
      kind="ghost"
      disabled={disabled}
      onPress={() => void listen()}
    />
  );
}
