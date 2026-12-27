'use client';

import { ChatSessions } from '@/components/social/chatSessions';
import { FX_CSS } from '@/components/social/fx';

export default function ChatsPage() {
  return (
    <div className="fx">
      <style>{FX_CSS}</style>
      <h1 style={{ fontSize: 24, fontWeight: 900, margin: '0 0 12px' }}>Your chats with Vexa</h1>
      <ChatSessions expanded />
    </div>
  );
}
