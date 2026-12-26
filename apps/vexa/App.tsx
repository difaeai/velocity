import { StatusBar } from 'expo-status-bar';
import React, { useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useEnter } from './src/anim';
import { hydrate } from './src/money';
import AppShell from './src/screens/AppShell';
import AuthScreen from './src/screens/AuthScreen';
import SplashScreen from './src/screens/SplashScreen';
import StoryScreen from './src/screens/StoryScreen';
import { hasSession, resumeSession } from './src/session';
import { C } from './src/theme';

type Stage = 'splash' | 'story' | 'auth' | 'app';

/** Every stage change is one cross-fade; remounting on the key starts it. */
function Fade({ children }: { children: React.ReactNode }) {
  const enter = useEnter(0, { y: 0, duration: 420 });
  return <Animated.View style={[styles.fill, enter]}>{children}</Animated.View>;
}

/** A promise that gives up rather than hold the splash for a dead network. */
const within = <T,>(job: Promise<T>, ms: number, fallback: T) =>
  Promise.race([job, new Promise<T>((ok) => setTimeout(() => ok(fallback), ms))]);

export default function App() {
  const [stage, setStage] = useState<Stage>('splash');

  /**
   * Signing back in happens *behind* the splash, which holds the screen for
   * five seconds anyway — so staying signed in costs a returning customer no
   * wait at all. The promise is started once, on the first render, and the
   * splash's own ending waits on whatever it decided.
   */
  const resumed = useRef<Promise<boolean> | null>(null);
  // Read before the resume runs: a refusal from Google deletes the file, and a
  // customer whose token merely expired should still not sit through the story.
  const known = useRef(false);
  if (!resumed.current) {
    known.current = hasSession();
    resumed.current = within(
      (async () => {
        const a = await resumeSession();
        if (!a) return false;
        await hydrate(a);
        return true;
      })().catch(() => false),
      9000,
      false,
    );
  }

  // A phone that has signed in before never sees the opening story again, even
  // when the token has since been revoked: it knows what Vexa is.
  const afterSplash = async () => setStage((await resumed.current!) ? 'app' : known.current ? 'auth' : 'story');

  return (
    // Every screen draws its own edges, so the provider is the only thing that
    // knows where the notch, the island and the gesture bar are. Android has
    // been edge-to-edge since SDK 54, so this is not an iPhone nicety.
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar style="light" />
        <Fade key={stage}>
          {stage === 'splash' ? <SplashScreen onDone={() => void afterSplash()} /> : null}
          {stage === 'story' ? <StoryScreen onDone={() => setStage('auth')} /> : null}
          {stage === 'auth' ? <AuthScreen onDone={() => setStage('app')} /> : null}
          {stage === 'app' ? <AppShell onLogout={() => setStage('auth')} /> : null}
        </Fade>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  fill: { flex: 1 },
});
