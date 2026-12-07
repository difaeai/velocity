'use client';

/**
 * Velocity Ambassador Program — the admin desk.
 *
 * Two jobs, two tabs: read the applications and decide them, then watch the
 * approved ambassadors work their targets.
 *
 * The number that matters on this page is "remaining". The owner described the
 * desk in exactly those terms — a count that goes 74, 73, 72 as active users
 * come in — because it is the only figure that answers the question an admin
 * actually has, which is whether this person is going to earn their salary.
 *
 * ONE TARGET ON A LADDER (owner, 2026-12-07)
 * 75 active users pays PKR 20,000 a month, 150 pays PKR 50,000, and there is
 * nothing else: the old second target and the per-sale commission were both
 * removed. An ACTIVE user signed up on the code, saved a route in My Routes and
 * has taken at least one ride. That count is computed from live documents on
 * every load (backend ambassadors/index.ts), so it can go DOWN as well as up
 * only if a route is deleted — it is never a stored counter.
 */

import { useCallback, useEffect, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, setDoc, where } from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { adminApi } from '@/lib/api';
import { Badge, Button, Card, StatCard } from '@/components/ui';

type Tab = 'applications' | 'ambassadors' | 'settings';

interface Application {
  id: string;
  uid: string;
  fullName?: string;
  mobile?: string | null;
  cvUrl?: string | null;
  cnicUrl?: string | null;
  about?: string | null;
  status: string;
  rejectionReason?: string | null;
  submittedAt?: { seconds: number };
}

interface Progress {
  activeUsers: number;
  tier: 0 | 1 | 2;
  salaryPkr: number;
  nextTargetUsers: number | null;
  nextSalaryPkr: number | null;
  usersRemaining: number;
}

interface Ambassador {
  uid: string;
  fullName: string;
  mobile: string | null;
  referralCode: string;
  status: string;
  payoutAccount: { accountTitle?: string; accountNumber?: string; bankName?: string } | null;
  /** Everyone who typed the code in. Not a target — context next to `progress`. */
  usersOnboarded: number;
  progress: Progress;
}

interface Settings {
  tier1Users: number;
  tier1SalaryPkr: number;
  tier2Users: number;
  tier2SalaryPkr: number;
  currency: string;
}

const pkr = (n: number) => `PKR ${n.toLocaleString('en-PK')}`;

export default function AmbassadorsPage() {
  const [tab, setTab] = useState<Tab>('applications');
  const [apps, setApps] = useState<Application[]>([]);
  const [list, setList] = useState<Ambassador[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The queue is live: an application decided in another tab must not sit here
  // looking actionable.
  useEffect(() => {
    return onSnapshot(
      query(
        collection(db, 'ambassadorApplications'),
        where('status', 'in', ['pending', 'resubmit']),
        orderBy('submittedAt', 'desc'),
      ),
      (snap) => {
        setApps(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Application));
        setError(null);
      },
      // Never swallowed into an empty list. This query needs a composite index
      // on (status, submittedAt), and while one was missing the queue read
      // "Nothing waiting." — which is not an error anybody investigates, so
      // applications sat unapproved and nobody could see why.
      (e) => setError(`The application queue could not be read: ${e.message}`),
    );
  }, []);

  const loadList = useCallback(async () => {
    try {
      const res = await adminApi.adminListAmbassadors({});
      setList(res.ambassadors);
      setSettings(res.settings);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load ambassadors.');
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  async function decide(uid: string, decision: 'approve' | 'reject' | 'resubmit') {
    let reason: string | undefined;
    if (decision !== 'approve') {
      // The applicant is shown this verbatim, so it is never optional.
      reason = window.prompt('Why? The applicant is shown this.') ?? undefined;
      if (!reason) return;
    }
    setBusy(uid);
    try {
      const res = await adminApi.adminReviewAmbassador({ uid, decision, reason });
      await loadList();
      if (decision === 'approve') {
        window.alert(`Approved. Their code is ${res.code}.`);
      }
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not save that decision.');
    } finally {
      setBusy(null);
    }
  }

  const salaried = list.filter((a) => a.progress.tier > 0).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Ambassadors</h1>
        <p className="text-sm text-muted">
          The Velocity Ambassador Program — apply, approve, and watch the targets.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Waiting for approval" value={String(apps.length)} />
        <StatCard label="Ambassadors" value={String(list.length)} />
        <StatCard label="On salary" value={String(salaried)} />
        <StatCard
          label="Active users"
          value={String(list.reduce((n, a) => n + a.progress.activeUsers, 0))}
        />
      </div>

      <div className="flex gap-2">
        {(['applications', 'ambassadors', 'settings'] as Tab[]).map((t) => (
          <Button key={t} variant={tab === t ? 'primary' : 'secondary'} onClick={() => setTab(t)}>
            {t === 'applications'
              ? `Applications (${apps.length})`
              : t === 'ambassadors'
                ? `Ambassadors (${list.length})`
                : 'Settings'}
          </Button>
        ))}
      </div>

      {error ? <Card><p className="text-sm text-red-400">{error}</p></Card> : null}

      {tab === 'applications' ? (
        apps.length === 0 ? (
          <Card><p className="text-sm text-muted">Nothing waiting.</p></Card>
        ) : (
          <div className="space-y-4">
            {apps.map((a) => (
              <Card key={a.id}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="font-semibold">{a.fullName ?? a.uid}</p>
                    <p className="text-sm text-muted">{a.mobile ?? 'No number on the account'}</p>
                    {a.about ? <p className="mt-2 max-w-xl text-sm">{a.about}</p> : null}
                    <div className="mt-3 flex gap-3 text-sm">
                      {a.cvUrl ? (
                        <a className="underline" href={a.cvUrl} target="_blank" rel="noreferrer">
                          Open CV
                        </a>
                      ) : null}
                      {a.cnicUrl ? (
                        <a className="underline" href={a.cnicUrl} target="_blank" rel="noreferrer">
                          Open CNIC
                        </a>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button disabled={busy === a.uid} onClick={() => decide(a.uid, 'approve')}>
                      Approve
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy === a.uid}
                      onClick={() => decide(a.uid, 'resubmit')}
                    >
                      Ask again
                    </Button>
                    <Button
                      variant="danger"
                      disabled={busy === a.uid}
                      onClick={() => decide(a.uid, 'reject')}
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : null}

      {tab === 'ambassadors' ? (
        list.length === 0 ? (
          <Card><p className="text-sm text-muted">No ambassadors yet.</p></Card>
        ) : (
          <div className="space-y-4">
            {list.map((a) => (
              <Card key={a.uid}>
                <div className="flex flex-wrap items-start justify-between gap-6">
                  <div className="min-w-[200px]">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold">{a.fullName}</p>
                      <Badge label={a.progress.tier > 0 ? 'salary' : 'working'} />
                    </div>
                    <p className="text-sm text-muted">{a.mobile ?? '—'}</p>
                    <p className="mt-1 font-mono text-lg">{a.referralCode}</p>
                  </div>

                  {/* The counts, as the owner asked for them: what is left. */}
                  <div className="flex gap-8">
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted">Active users</p>
                      <p className="text-xl font-bold">{a.progress.activeUsers}</p>
                      <p className="text-sm text-muted">
                        {a.progress.nextTargetUsers === null
                          ? 'top target met'
                          : `remaining ${a.progress.usersRemaining} to ${a.progress.nextTargetUsers}`}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted">Signed up</p>
                      <p className="text-xl font-bold">{a.usersOnboarded}</p>
                      <p className="text-sm text-muted">needs a route and a ride</p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted">Salary</p>
                      <p className="text-xl font-bold">
                        {a.progress.tier > 0 ? pkr(a.progress.salaryPkr) : '—'}
                      </p>
                      <p className="text-sm text-muted">
                        {a.progress.tier > 0 ? 'a month' : 'not reached yet'}
                      </p>
                    </div>
                  </div>

                  <div className="min-w-[180px] text-sm">
                    <p className="text-xs uppercase tracking-wide text-muted">Pay into</p>
                    {a.payoutAccount?.accountNumber ? (
                      <>
                        <p className="font-mono">{a.payoutAccount.accountNumber}</p>
                        <p className="text-muted">
                          {a.payoutAccount.accountTitle} · {a.payoutAccount.bankName}
                        </p>
                      </>
                    ) : (
                      <p className="text-muted">Not added yet</p>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : null}

      {tab === 'settings' && settings ? (
        <SettingsPanel settings={settings} onSaved={loadList} />
      ) : null}
    </div>
  );
}

/**
 * The targets and the money. Written straight to `config/ambassadorSettings`,
 * which the backend reads field by field — so a half-saved document still
 * produces usable targets rather than zero ones.
 */
function SettingsPanel({ settings, onSaved }: { settings: Settings; onSaved: () => void }) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await setDoc(doc(db, 'config', 'ambassadorSettings'), form, { merge: true });
      onSaved();
      window.alert('Saved.');
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  const field = (
    key: keyof Settings,
    label: string,
    hint: string,
  ) => (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      <input
        type="number"
        className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2"
        value={String(form[key] ?? 0)}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
      />
      <span className="block text-xs text-muted">{hint}</span>
    </label>
  );

  return (
    <Card>
      <div className="grid gap-4 md:grid-cols-2">
        {field('tier1Users', 'Primary target — active users', 'Signed up with the code, saved a route in My Routes, and has taken at least one ride. All three, or they do not count.')}
        {field('tier1SalaryPkr', 'Primary salary (PKR / month)', 'Paid monthly once the primary target is reached.')}
        {field('tier2Users', 'Second target — active users', 'The higher rung. Reaching it replaces the primary salary, it does not add to it.')}
        {field('tier2SalaryPkr', 'Full salary (PKR / month)', 'Paid monthly once the second target is reached.')}
      </div>
      <div className="mt-4">
        <Button disabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Card>
  );
}
