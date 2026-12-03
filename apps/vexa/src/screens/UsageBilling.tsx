import React, { useState } from 'react';
import { View } from 'react-native';
import { Btn } from '../components/kit';
import Billing from './Billing';
import Usage from './Usage';

export default function UsageBilling({ onOpen }: { onOpen: (title: string) => void }) {
  const [tab, setTab] = useState<'Usage' | 'Billing'>('Usage');
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16 }}>
        {(['Usage', 'Billing'] as const).map((name) => (
          <Btn key={name} small label={name} kind={tab === name ? 'primary' : 'ghost'} onPress={() => setTab(name)} />
        ))}
      </View>
      {tab === 'Usage' ? <Usage onOpen={onOpen} /> : <Billing onOpen={onOpen} />}
    </View>
  );
}
