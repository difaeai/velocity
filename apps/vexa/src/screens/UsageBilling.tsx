/**
 * Usage and Billing behind one title, because they answer the same question
 * from two ends: what the work spent, and what was paid for it.
 *
 * Both halves are whole screens of their own, reached from the drawer as well;
 * this only decides which one is in front. It used to be two loose small
 * buttons, which read as actions rather than as where you are.
 */
import React, { useState } from 'react';
import { View } from 'react-native';

import { Segment } from '../components/kit';
import Billing from './Billing';
import Usage from './Usage';

type Half = 'Usage' | 'Billing';

const HALVES: Array<{ key: Half; label: string }> = [
  { key: 'Usage', label: 'What it spent' },
  { key: 'Billing', label: 'What you paid' },
];

export default function UsageBilling({ onOpen }: { onOpen: (title: string) => void }) {
  const [half, setHalf] = useState<Half>('Usage');
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 2 }}>
        <Segment items={HALVES} value={half} onChange={setHalf} />
      </View>
      {half === 'Usage' ? <Usage onOpen={onOpen} /> : <Billing onOpen={onOpen} />}
    </View>
  );
}
