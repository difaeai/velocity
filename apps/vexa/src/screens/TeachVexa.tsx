/**
 * Make me Learn, on the phone — the standing instructions.
 *
 * Everything on this screen is read by every employee on every job, so it is
 * the one place where a sentence changes all the work at once. It writes the
 * same `adminUpdateSocialSettings` the console writes and reads the same
 * settings back, so a rule set here is the rule there.
 *
 * It is deliberately the short version. The console's automation page also
 * holds the format rotation, the platform list, the angle rotation and the
 * comment settings — lists that are tedious on a phone and are set once. What
 * changes often, and what somebody actually thinks of while away from a desk,
 * is a rule ("never say this", "this month we are pushing that") and whether
 * the team may post without asking. Those are here.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { call, type Account } from '../api';
import Glass from '../components/Glass';
import { CapIcon, ShieldIcon } from '../components/Icons';
import {
  Btn,
  Empty,
  ErrorNote,
  Field,
  Lede,
  Page,
  SectionTitle,
  SkeletonList,
  ToggleRow,
  useToast,
} from '../components/kit';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

type Settings = {
  enabled?: boolean;
  autoPublish?: boolean;
  dailyStory?: boolean;
  postsPerDay?: number;
  runHour?: number;
  crewInstructions?: string;
  brief?: { about?: string; posts?: string; viral?: string; avoid?: string };
  goal?: string;
};

export default function TeachVexa() {
  const { account, me } = useDb();
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [settings, setSettings, hadSettings] = useKept<Settings | null>('teach.settings', null);
  const [first, setFirst] = useState(!hadSettings);
  const [error, setError] = useState('');
  const [rules, setRules] = useState('');
  const [avoid, setAvoid] = useState('');
  const [goal, setGoal] = useState('');
  const [saving, setSaving] = useState('');
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    try {
      const res = await call<{ settings: Settings }>('adminGetSocialSettings', {}, account);
      setSettings(res.settings);
      setRules(res.settings.crewInstructions ?? '');
      setAvoid(res.settings.brief?.avoid ?? '');
      setGoal(res.settings.goal ?? '');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your settings.');
    } finally {
      setFirst(false);
    }
  }, [account]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(what: string, fields: Record<string, unknown>, line: string, a: Account) {
    setSaving(what);
    try {
      const res = await call<{ settings: Settings }>('adminUpdateSocialSettings', fields, a);
      setSettings(res.settings);
      say(line);
    } catch (e) {
      say(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving('');
    }
  }

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<CapIcon size={30} />}
          title="Teaching Vexa needs your workspace"
          line="Finish setting up your business and everything you teach your team lands here."
        />
      </Page>
    );
  }

  if (first) {
    return (
      <Page>
        <SkeletonList rows={3} />
      </Page>
    );
  }
  if (error || !settings || !account) {
    return (
      <Page>
        <ErrorNote onRetry={() => void load()} line={error || 'Could not read your settings.'} />
      </Page>
    );
  }

  return (
    <Page>
      <Lede text="Everything here is read by your whole team on every single job. One sentence changes all the work at once." />

      <SectionTitle text="WHAT YOU WANT OUT OF THIS" />
      <Field
        label="In your own words"
        value={goal}
        onChangeText={setGoal}
        placeholder="Sales, enquiries, or a name people know"
        multiline
      />
      <Btn
        label={saving === 'goal' ? 'Saving…' : 'Save'}
        onPress={() => void save('goal', { goal: goal.trim() }, 'Saved. Your team reads it on every job.', account)}
        disabled={Boolean(saving) || goal.trim() === (settings.goal ?? '')}
        full
      />

      <SectionTitle text="STANDING INSTRUCTIONS" />
      <Glass style={st.card}>
        <Text style={st.meta}>
          Tone, this month&apos;s offer, a word you never want to see again. Written the way you would say it to a
          person.
        </Text>
      </Glass>
      <Field label="Tell your team" value={rules} onChangeText={setRules} placeholder="This month we are pushing…" multiline lines={6} />
      <Btn
        label={saving === 'rules' ? 'Saving…' : 'Save'}
        onPress={() => void save('rules', { crewInstructions: rules.trim() }, 'Saved. Everyone reads it from now on.', account)}
        disabled={Boolean(saving) || rules.trim() === (settings.crewInstructions ?? '')}
        full
      />

      <SectionTitle text="WHAT MUST NEVER HAPPEN" />
      <Field
        label="Rules, not preferences"
        value={avoid}
        onChangeText={setAvoid}
        placeholder="Claims we cannot back, words we never use, anything off limits"
        multiline
        lines={5}
      />
      <Btn
        label={saving === 'avoid' ? 'Saving…' : 'Save'}
        onPress={() =>
          void save('avoid', { brief: { ...(settings.brief ?? {}), avoid: avoid.trim() } }, 'Saved as a rule.', account)
        }
        disabled={Boolean(saving) || avoid.trim() === (settings.brief?.avoid ?? '')}
        full
      />

      <SectionTitle text="HOW IT RUNS" />
      <ToggleRow
        icon={<ShieldIcon size={19} />}
        label="Your team works each day"
        sub={`${settings.postsPerDay ?? 1} piece${(settings.postsPerDay ?? 1) === 1 ? '' : 's'} a day, starting at ${settings.runHour ?? 9}:00`}
        value={Boolean(settings.enabled)}
        onChange={(v) => void save('enabled', { enabled: v }, v ? 'Your team is working.' : 'Your team has stopped.', account)}
      />
      <ToggleRow
        icon={<ShieldIcon size={19} />}
        label="Post without asking me"
        sub="Off means every piece waits for your yes. On means it goes out the moment it is finished."
        value={Boolean(settings.autoPublish)}
        onChange={(v) =>
          void save(
            'autoPublish',
            { autoPublish: v },
            v ? 'It will post without asking.' : 'Every piece will wait for you.',
            account,
          )
        }
      />
      <ToggleRow
        icon={<ShieldIcon size={19} />}
        label="A story every day"
        sub="On top of the rotation, for the people who already follow you"
        value={Boolean(settings.dailyStory)}
        onChange={(v) => void save('dailyStory', { dailyStory: v }, 'Saved.', account)}
      />
      {toast}
    </Page>
  );
}

const st = StyleSheet.create({
  card: { padding: 13, borderRadius: R.lg, marginBottom: 10 },
  meta: { color: C.textDim, fontSize: 12.5, lineHeight: 19 },
});
