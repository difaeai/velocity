/**
 * Product Hunt, on the phone — what is worth selling, and where to buy it.
 *
 * The same `productHuntSearch` the work desk calls and the same `productHunts`
 * documents read back. A hunt takes several minutes because it is a real
 * grounded search, so the screen opens on the last one rather than starting a
 * new one.
 *
 * The honesty is the whole feature, and it is kept here exactly as the desk
 * keeps it: every figure on a card is a figure a page stated. A price that was
 * not published shows as “—”, never as a guess, and there is no sales estimate
 * anywhere — nobody publishes real sales volume, so the desk does not pretend
 * to know it. The score says how many of its four checks had anything real
 * behind them, which is the part that tells you whether to trust it.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { call, queryDocs, type Account } from '../api';
import Glass from '../components/Glass';
import { HuntIcon, StarIcon } from '../components/Icons';
import {
  Btn,
  Chips,
  Empty,
  ErrorNote,
  Field,
  Lede,
  Page,
  SectionTitle,
  Sheet,
  SkeletonList,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

const CATEGORIES = [
  { id: 'home', label: 'Home & kitchen' },
  { id: 'beauty', label: 'Beauty & care' },
  { id: 'fashion', label: 'Clothing' },
  { id: 'electronics', label: 'Phone & electronics' },
  { id: 'baby', label: 'Baby & kids' },
  { id: 'fitness', label: 'Fitness & outdoors' },
  { id: 'pet', label: 'Pet supplies' },
  { id: 'auto', label: 'Car & bike' },
  { id: 'office', label: 'Office' },
  { id: 'health', label: 'Health' },
] as const;

type Vendor = { name?: string; url?: string; price?: number | null; where?: string; city?: string; supply?: boolean };

type Product = {
  name?: string;
  what?: string;
  buyer?: string;
  demand?: string;
  risks?: string[];
  signals?: { rating?: number | null; reviews?: number | null; retail?: number | null; cost?: number | null; sellers?: number | null };
  score?: { score?: number; known?: number; reasons?: string[]; gaps?: string[] };
  vendors?: Vendor[];
};

type Hunt = {
  docId: string;
  ask?: string;
  category?: string | null;
  currency?: string;
  country?: string;
  atMs?: number;
  products?: Product[];
};

export default function ProductHunt() {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [hunts, setHunts, hadHunts] = useKept<Hunt[]>('hunt.rows', []);
  const [first, setFirst] = useState(!hadHunts);
  const [error, setError] = useState('');
  const [category, setCategory] = useState<string>('');
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ product: Product; currency: string } | null>(null);
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    try {
      const rows = await queryDocs<Hunt>(base ? `${base}/productHunts` : 'productHunts', null, account, {
        orderBy: 'atMs',
        limit: 6,
      });
      setHunts(rows);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your hunts.');
    } finally {
      setFirst(false);
    }
  }, [account, base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function hunt(a: Account) {
    setBusy(true);
    try {
      await call(
        'productHuntSearch',
        { ...(category ? { category } : {}), ...(ask.trim() ? { ask: ask.trim() } : {}) },
        a,
      );
      setAsk('');
      await load();
      say('Found what it could.');
    } catch (e) {
      say(e instanceof Error ? e.message : 'The hunt did not finish.');
    } finally {
      setBusy(false);
    }
  }

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<HuntIcon size={30} />}
          title="Product Hunt opens with your workspace"
          line="Finish setting up your business in Vexa and the hunt opens here."
        />
      </Page>
    );
  }

  const latest = hunts[0];
  const currency = latest?.currency ?? 'PKR';

  return (
    <Page>
      <Lede text="What is worth selling where you are, and the vendors who actually stock it. Every figure here is one a page stated — nothing is estimated, and there is no sales guess anywhere." />

      <SectionTitle text="WHAT TO LOOK FOR" />
      <Chips
        items={CATEGORIES.map((c) => c.label)}
        on={category ? [CATEGORIES.find((c) => c.id === category)?.label ?? ''] : []}
        onToggle={(label) => {
          const hit = CATEGORIES.find((c) => c.label === label);
          setCategory(hit && hit.id !== category ? hit.id : '');
        }}
      />
      <Field
        label="Or say it yourself"
        value={ask}
        onChangeText={setAsk}
        placeholder="Something people in Lahore keep asking for"
      />
      <Btn
        icon={<HuntIcon size={18} />}
        label={busy ? 'Hunting — a few minutes…' : 'Go and look'}
        onPress={() => account && void hunt(account)}
        disabled={busy || (!category && !ask.trim())}
        full
      />

      {first ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <ErrorNote onRetry={() => void load()} line={error} />
      ) : !latest?.products?.length ? (
        <Empty
          icon={<HuntIcon size={28} />}
          title="Nothing hunted yet"
          line="Pick a kind of product or say what you are after, and the desk goes and reads real listings and real vendors."
        />
      ) : (
        <>
          <SectionTitle
            text={(latest.ask || CATEGORIES.find((c) => c.id === latest.category)?.label || 'FOUND').toUpperCase()}
            right={<Tag text={`${latest.products.length}`} tone="lime" />}
          />
          {latest.products.map((p, i) => (
            <Stagger key={p.name ?? String(i)} index={i}>
              <Glass style={st.card} onPress={() => setOpen({ product: p, currency })}>
                <View style={st.head}>
                  <Text style={st.name} numberOfLines={1}>
                    {p.name}
                  </Text>
                  {typeof p.score?.score === 'number' ? (
                    <Tag
                      text={`${p.score.score}/100 · ${p.score.known ?? 0} of 4 known`}
                      tone={p.score.score >= 70 ? 'green' : p.score.score >= 45 ? 'lime' : 'dim'}
                    />
                  ) : null}
                </View>
                <Text style={st.body} numberOfLines={2}>
                  {p.what}
                </Text>
                <Text style={st.meta}>
                  {p.signals?.retail ? `Sells for ${p.signals.retail.toLocaleString('en-PK')} ${currency}` : 'Retail price not published'}
                  {p.signals?.cost ? ` · a seller pays ${p.signals.cost.toLocaleString('en-PK')}` : ' · wholesale not published'}
                </Text>
              </Glass>
            </Stagger>
          ))}
        </>
      )}

      {open ? (
        <Sheet open onClose={() => setOpen(null)} title={open.product.name ?? 'Product'}>
          <Text style={st.body}>{open.product.what}</Text>
          {open.product.buyer ? (
            <>
              <SectionTitle text="WHO BUYS IT" />
              <Text style={st.body}>{open.product.buyer}</Text>
            </>
          ) : null}

          <SectionTitle text="THE NUMBERS A PAGE ACTUALLY STATED" />
          {(
            [
              ['Sells for', open.product.signals?.retail, open.currency],
              ['A seller pays', open.product.signals?.cost, open.currency],
              ['Rating', open.product.signals?.rating, ''],
              ['Reviews', open.product.signals?.reviews, ''],
              ['Shops selling it', open.product.signals?.sellers, ''],
            ] as const
          ).map(([label, v, unit]) => (
            <Text key={label} style={st.meta}>
              {label}: {typeof v === 'number' ? `${v.toLocaleString('en-PK')}${unit ? ` ${unit}` : ''}` : '—'}
            </Text>
          ))}

          {open.product.score?.reasons?.length ? (
            <>
              <SectionTitle text="WHY IT SCORED THAT" />
              {open.product.score.reasons.map((r) => (
                <Text key={r} style={st.meta}>
                  • {r}
                </Text>
              ))}
            </>
          ) : null}
          {open.product.score?.gaps?.length ? (
            <Text style={st.warn}>The score is blind to: {open.product.score.gaps.join('; ')}</Text>
          ) : null}

          {open.product.vendors?.length ? (
            <>
              <SectionTitle text="WHERE TO BUY IT" />
              {open.product.vendors.map((v) => (
                <Glass key={`${v.name}${v.url}`} style={st.vendor} onPress={() => v.url && void Linking.openURL(v.url)}>
                  <View style={st.head}>
                    <Text style={st.vendorName} numberOfLines={1}>
                      {v.name}
                    </Text>
                    {v.supply ? <Tag text="sells to sellers" tone="green" /> : null}
                  </View>
                  <Text style={st.meta}>
                    {typeof v.price === 'number' ? `${v.price.toLocaleString('en-PK')} ${open.currency}` : 'price not published'}
                    {v.city ? ` · ${v.city}` : ''}
                    {v.where ? ` · ${v.where}` : ''}
                  </Text>
                </Glass>
              ))}
            </>
          ) : null}

          {open.product.risks?.length ? (
            <>
              <SectionTitle text="WHAT COULD GO WRONG" />
              {open.product.risks.map((r) => (
                <Text key={r} style={st.meta}>
                  • {r}
                </Text>
              ))}
            </>
          ) : null}
          {open.product.demand ? (
            <>
              <SectionTitle text="WHO IS ASKING FOR IT" />
              <Text style={st.body}>{open.product.demand}</Text>
            </>
          ) : null}
          <View style={st.footnote}>
            <StarIcon size={14} />
            <Text style={st.meta}>No sales estimate is shown because nobody publishes one that is real.</Text>
          </View>
        </Sheet>
      ) : null}
      {toast}
    </Page>
  );
}

const st = StyleSheet.create({
  card: { padding: 12, borderRadius: R.lg, marginBottom: 10 },
  vendor: { padding: 10, borderRadius: R.md, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: C.text, fontWeight: '700', flex: 1 },
  vendorName: { color: C.text, fontWeight: '600', flex: 1 },
  body: { color: C.text, lineHeight: 22, marginTop: 4 },
  meta: { color: C.textDim, fontSize: 12.5, marginTop: 4, lineHeight: 19 },
  warn: { color: '#FFC24B', fontSize: 12.5, marginTop: 10, lineHeight: 19 },
  footnote: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16 },
});
