import { useState } from 'react';
import { Bell, X } from 'lucide-react';
import { apiFetch } from '../api.ts';

interface PushAlertsModalProps {
  onClose: () => void;
  onSubscribed: () => void;
  followedTeams: string[];
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function PushAlertsModal({ onClose, onSubscribed, followedTeams }: PushAlertsModalProps) {
  const [wickets, setWickets] = useState(true);
  const [boundaries, setBoundaries] = useState(false);
  const [inningsEnd, setInningsEnd] = useState(true);
  const [matchStart, setMatchStart] = useState(false);
  const [followedTeam, setFollowedTeam] = useState(followedTeams[0] || '');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator)) {
        throw new Error('Web Push is not supported in this browser.');
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        throw new Error('Notification permission denied.');
      }
      const reg = await navigator.serviceWorker.ready;
      if ('pushManager' in reg) {
        const { publicKey } = await apiFetch<{ publicKey: string }>('/api/push/vapid-key');
        const sub =
          (await reg.pushManager.getSubscription()) ||
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
          }));
        await apiFetch('/api/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            subscription: sub.toJSON(),
            preferences: {
              wickets,
              boundaries,
              inningsEnd,
              matchStart,
              followedTeam: followedTeam.trim() || null,
            },
          }),
        });
      }
      setStatus('Push alerts enabled!');
      onSubscribed();
      setTimeout(onClose, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enable push alerts');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="push-modal-title"
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-emerald-400" />
            <h2 id="push-modal-title" className="text-base font-bold text-white">
              Match Push Alerts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close push settings"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 text-xs text-slate-200">
          {[
            { label: 'Wickets', val: wickets, set: setWickets },
            { label: 'Boundaries (4s & 6s)', val: boundaries, set: setBoundaries },
            { label: 'End of Innings', val: inningsEnd, set: setInningsEnd },
            { label: 'Match Start', val: matchStart, set: setMatchStart },
          ].map((item) => (
            <label
              key={item.label}
              className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2"
            >
              <span>{item.label}</span>
              <input
                type="checkbox"
                checked={item.val}
                onChange={(e) => item.set(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
            </label>
          ))}

          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              Only for team (optional, e.g. IND)
            </label>
            <input
              type="text"
              value={followedTeam}
              onChange={(e) => setFollowedTeam(e.target.value)}
              placeholder="All teams"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div role="alert" className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}
        {status && (
          <div className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {status}
          </div>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="mt-4 w-full rounded-xl bg-emerald-500 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {saving ? 'Subscribing...' : 'Save & Enable Push Alerts'}
        </button>
      </div>
    </div>
  );
}
