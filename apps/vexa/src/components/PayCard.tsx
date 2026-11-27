/**
 * The payment screen: a card typed in the app and charged there and then.
 *
 * Nobody is sent to a web page. What the gateway keeps of the card is its brand
 * and last four digits, which is all a payment row ever shows; the number lives
 * in this component's state until the answer comes back, and is wiped with it.
 * The card is checked here first — the checksum, the expiry, the CVC — so an
 * obvious typo is answered at once instead of by the bank.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAction } from '../net';
import { approvePayment, cardBrand, cardFault, chargeCard, pkr, refusePayment, startPayment, type Payment } from '../store';
import { C } from '../theme';
import { CardIcon, ShieldIcon } from './Icons';
import { Btn, Field, Sheet, Tag } from './kit';

/** The number in fours as it is typed; Amex is 4-6-5 on the card itself. */
function group(digits: string): string {
  if (cardBrand(digits) === 'Amex') return digits.replace(/^(\d{4})(\d{0,6})(\d{0,5}).*$/, (_, a, b, c) => [a, b, c].filter(Boolean).join(' '));
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export default function PayCard({
  open,
  what,
  amount,
  buys,
  onClose,
  onPaid,
}: {
  open: boolean;
  /** What is being bought, as the row and the receipt read it. */
  what: string;
  /** In dollars. */
  amount: number;
  /** The plan this buys, or null for credits. */
  buys: Payment['buys'];
  onClose: () => void;
  /** The money is in: switch on what was paid for. */
  onPaid: (pay: Payment) => void;
}) {
  const take = useAction();
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [fault, setFault] = useState('');

  const digits = number.replace(/\D/g, '');
  const brand = cardBrand(digits);
  const amex = brand === 'Amex';

  const clear = () => {
    setNumber('');
    setName('');
    setExp('');
    setCvc('');
    setFault('');
  };

  const close = () => {
    clear();
    onClose();
  };

  const submit = () => {
    const card = { number, name, exp, cvc };
    const wrong = cardFault(card);
    if (wrong) return setFault(wrong);

    take.run(1900, () => {
      const answer = chargeCard(card);
      const pay = startPayment({ what, amount, method: 'card', buys, ref: answer.ref, card: answer.card });
      if (!answer.ok) {
        refusePayment(pay.id, answer.reason ?? 'The payment did not go through.');
        setFault(answer.reason ?? 'The payment did not go through.');
        return;
      }
      approvePayment(pay.id);
      clear();
      onClose();
      onPaid(pay);
    });
  };

  return (
    <Sheet open={open} onClose={close} title={`Pay $${amount}`}>
      <View style={st.head}>
        <CardIcon size={20} />
        <View style={{ flex: 1 }}>
          <Text style={st.what}>{what}</Text>
          <Text style={st.sub}>
            ${amount} · PKR {pkr(amount).toLocaleString('en-US')}
          </Text>
        </View>
        {digits.length >= 2 && brand !== 'Card' ? <Tag text={brand} tone="lime" /> : null}
      </View>

      <Field
        label="CARD NUMBER"
        value={group(digits)}
        onChangeText={(v) => {
          setNumber(v.replace(/\D/g, '').slice(0, amex ? 15 : 19));
          setFault('');
        }}
        keyboard="number-pad"
        placeholder="4242 4242 4242 4242"
      />
      <Field
        label="NAME ON CARD"
        value={name}
        onChangeText={(v) => {
          setName(v);
          setFault('');
        }}
        placeholder="Hassan Zahir"
      />
      <View style={st.twoUp}>
        <Field
          label="EXPIRY"
          value={exp}
          onChangeText={(v) => {
            const d = v.replace(/\D/g, '').slice(0, 4);
            setExp(d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d);
            setFault('');
          }}
          keyboard="number-pad"
          placeholder="09 / 29"
          style={{ flex: 1 }}
        />
        <Field
          label="CVC"
          value={cvc}
          onChangeText={(v) => {
            setCvc(v.replace(/\D/g, '').slice(0, amex ? 4 : 3));
            setFault('');
          }}
          keyboard="number-pad"
          placeholder={amex ? '1234' : '123'}
          style={{ flex: 1 }}
        />
      </View>

      {fault ? <Text style={st.fault}>{fault}</Text> : null}
      {take.slow ? <Text style={st.slow}>The bank is slow to answer — still taking the payment.</Text> : null}

      <Btn label={take.busy ? 'Taking the payment…' : `Pay $${amount}`} busy={take.busy} onPress={submit} full />

      <View style={st.safe}>
        <ShieldIcon size={15} />
        <Text style={st.safeText}>
          The number goes straight to the payment provider. Vexa keeps the brand and the last four digits, nothing else.
        </Text>
      </View>
    </Sheet>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 14 },
  what: { color: C.text, fontSize: 14, fontWeight: '800' },
  sub: { color: C.textDim, fontSize: 11.5, marginTop: 2 },

  twoUp: { flexDirection: 'row', gap: 10 },
  fault: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
  slow: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginBottom: 8 },

  safe: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 12 },
  safeText: { color: C.textFaint, fontSize: 10.5, flex: 1, lineHeight: 15 },
});
