import React from 'react';
import { Alert, Linking } from 'react-native';
import { Btn, Lede, Page } from '../components/kit';

export function openVexa(path: string) {
  void Linking.openURL('https://velocityrides.app' + path).catch(() => Alert.alert('Could not open Vexa', 'Check your browser and try again.'));
}

export default function LiveDesk({ path, description }: { path: string; description: string }) {
  return <Page><Lede text={description} />
    {path === 'ads' && <Btn label="Run an X ad" onPress={() => openVexa('/dashboard/social/ads#x-campaign')} />}
    <Btn label="Open workspace" onPress={() => openVexa('/dashboard/social/' + path)} />
    <Lede text="Sign in with your Vexa account if your browser asks." /></Page>;
}
