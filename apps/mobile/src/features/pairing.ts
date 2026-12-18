import { useState } from 'react';
import { ApiError, post } from '../services/api';
import type { DeviceSummary } from '../types/api';

export interface PairResult {
  device: DeviceSummary;
  connectionTest: { state: string; message: string };
}

/** Maps API pairing errors to actionable guidance. */
export function pairingErrorText(e: unknown): { title: string; message: string } {
  if (!(e instanceof ApiError)) return { title: 'Pairing failed', message: 'Something went wrong. Try again.' };
  switch (e.code) {
    case 'PAIRING_FAILED':
      return { title: 'Incorrect pairing information', message: 'The claim code does not match this serial number. Check the label or rescan the QR code.' };
    case 'DEVICE_NOT_FOUND':
      return { title: 'Device not found', message: e.message };
    case 'ALREADY_REGISTERED':
      return { title: 'Already registered', message: 'This device belongs to another account. Ask its owner to remove or transfer it.' };
    case 'UNSUPPORTED_MODEL':
      return { title: 'Unsupported manufacturer/model', message: e.message };
    case 'QR_UNRECOGNISED':
      return { title: 'Not a ScentOS pairing code', message: 'Scan the QR code printed on the device or shown in the simulator panel.' };
    case 'NETWORK':
      return { title: 'Can’t reach the server', message: e.message };
    default:
      return { title: 'Pairing failed', message: e.message };
  }
}

export function usePair() {
  const [result, setResult] = useState<PairResult | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pair = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<PairResult>('/devices/pair', body);
      setResult(r);
      return r;
    } catch (e) {
      setError(pairingErrorText(e));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { result, error, busy, pair, reset: () => { setResult(null); setError(null); } };
}
