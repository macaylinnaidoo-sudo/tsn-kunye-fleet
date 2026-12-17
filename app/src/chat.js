// In-app messages: who you can talk to, unread counts and new-message alerts, shared by every screen.
// Control room and client talk; control room and its drivers talk. Clients never message drivers.
// The database decides who may see what (see migration 20261217000000_messages_and_calls.sql).
import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from './lib';
import { alertUser } from './permissions';

export const SIDE_NAME = { driver: 'Driver', client: 'Client', control: 'Control room' };

let list = null;        // rows from chat_list(), or null while loading
let activeChat = null;  // the conversation on screen (its messages count as read)
const subs = new Set();
const emit = () => subs.forEach((f) => f());
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

export async function refreshChats() {
  const { data, error } = await supabase.rpc('chat_list');
  if (!error) { list = data ?? []; emit(); }
  return list ?? [];
}

export function useChats() {
  return useSyncExternalStore(subscribe, () => list, () => list);
}

export function useUnread() {
  const l = useChats();
  return (l ?? []).reduce((n, c) => n + (c.chat_id === activeChat ? 0 : c.unread || 0), 0);
}

export function setActiveChat(id) {
  activeChat = id;
  if (id && list) { list = list.map((c) => (c.chat_id === id ? { ...c, unread: 0 } : c)); emit(); }
}

// Keeps the list and badges live while signed in, and shows a phone notification for new messages.
export function useChatFeed(profile) {
  const id = profile?.id;
  useEffect(() => {
    if (!id || !['driver', 'dispatcher', 'manager', 'client'].includes(profile.role)) return undefined;
    refreshChats();
    const ch = supabase.channel('chat-feed-' + id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (e) => {
        const m = e.new;
        if (m && m.sender_id !== id && m.chat_id !== activeChat && m.kind !== 'call') {
          const body = m.kind === 'photo' ? 'Sent a photo' : m.kind === 'voice' ? 'Sent a voice note' : m.body;
          alertUser(`msg-${m.id}`, `Message from ${m.sender_name}`, body ?? '');
        }
        refreshChats();
      })
      .subscribe();
    // A new client or driver can appear without a message; refresh now and then.
    const t = setInterval(refreshChats, 5 * 60 * 1000);
    return () => { clearInterval(t); supabase.removeChannel(ch); list = null; };
  }, [id, profile?.role]);
}

export async function openChat(otherId) {
  const { data, error } = await supabase.rpc('open_chat', otherId ? { p_other: otherId } : {});
  if (error) throw error;
  return data;
}

export async function markRead(chatId) {
  await supabase.rpc('mark_chat_read', { p_chat: chatId });
}

export function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}
