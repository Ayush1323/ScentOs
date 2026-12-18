import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Badge, Banner, BottomSheet, Button, Card, EmptyState, Header, Input, KeyValue, ListItem, LoadingState, Screen, SwitchRow, Text } from '../../../src/components/ui';
import { BleError, inspect, scan, type GattInspection, type ScannedPeripheral } from '../../../src/services/ble/BleService';
import { errorMessage, post } from '../../../src/services/api';

/**
 * Bluetooth discovery. A peripheral is only offered for pairing when it matches a VERIFIED
 * BLE identification rule in the registry. Unknown peripherals can be inspected read-only and
 * submitted as a hardware discovery report — never controlled.
 */
export default function BleDiscover() {
  const router = useRouter();
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<ScannedPeripheral[]>([]);
  const [issue, setIssue] = useState<{ title: string; message: string } | null>(null);
  const [selected, setSelected] = useState<ScannedPeripheral | null>(null);
  const [gatt, setGatt] = useState<GattInspection | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [showUnnamed, setShowUnnamed] = useState(false);

  const start = async () => {
    setIssue(null);
    setFound([]);
    setScanning(true);
    try {
      await scan(10000, (p) =>
        setFound((prev) => {
          const others = prev.filter((x) => x.id !== p.id);
          return [...others, p].sort((a, b) => Number(!!b.name) - Number(!!a.name) || (b.rssi ?? -200) - (a.rssi ?? -200));
        }),
      );
    } catch (e) {
      const be = e as BleError;
      const titles: Record<string, string> = { POWERED_OFF: 'Bluetooth is off', PERMISSION_DENIED: 'Permission denied', UNAUTHORIZED: 'Bluetooth not allowed', UNSUPPORTED: 'Bluetooth unavailable' };
      setIssue({ title: titles[be.issue] ?? 'Scan failed', message: be.message });
    } finally {
      setScanning(false);
    }
  };

  const doInspect = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const g = await inspect(selected.id);
      setGatt(g);
      if (g.deviceName && !selected.name) {
        const named = { ...selected, name: g.deviceName };
        setSelected(named);
        setFound((prev) => prev.map((x) => (x.id === named.id ? named : x)));
      }
    } catch (e) {
      setIssue({ title: 'Device unavailable', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const submitReport = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await post('/integrations/discovery-reports', {
        transport: 'BLE', rssi: selected.rssi, serviceUuids: selected.serviceUuids, manufacturerData: selected.manufacturerData, name: selected.name ?? gatt?.deviceName ?? null,
        characteristics: gatt?.services.flatMap((s) => s.characteristics.map((c) => ({ service: s.uuid, uuid: c.uuid, properties: c.properties }))) ?? [], notes: notes || null,
      });
      setDone('Discovery report saved. The integration team can review it; the device stays unsupported until its protocol is documented and tested.');
      setSelected(null);
      setGatt(null);
    } catch (e) {
      setIssue({ title: 'Couldn’t save report', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Nearby Bluetooth" subtitle="Keep the phone close to the device" back={() => router.back()} />
      {issue ? <Banner tone="danger" title={issue.title} message={issue.message} /> : null}
      {done ? <Banner tone="success" title="Report saved" message={done} /> : null}
      <Banner tone="info" title="Bluetooth control needs a verified protocol" message="No scent machine’s Bluetooth protocol has been verified yet, so nearby devices cannot be paired over BLE. You can submit an unknown device for hardware discovery. Remote control of BLE-only devices requires a gateway." />
      <Button title={scanning ? 'Scanning…' : 'Scan for devices'} icon="bluetooth" loading={scanning} onPress={start} />
      {scanning && !found.length ? <LoadingState label="Looking for nearby devices…" /> : null}
      {found.length ? (
        <>
          <SwitchRow
            label="Show unnamed devices"
            description={`${found.filter((p) => p.name).length} named · ${found.filter((p) => !p.name).length} without a name (phones, watches, trackers often hide theirs)`}
            value={showUnnamed}
            onValueChange={setShowUnnamed}
          />
          <Card padded={false} style={{ paddingHorizontal: 16 }}>
            {found.filter((p) => showUnnamed || p.name).map((p) => (
              <ListItem
                key={p.id}
                icon="bluetooth-outline"
                title={p.name ?? (p.vendor ? `${p.vendor} device (unnamed)` : 'Unnamed device')}
                subtitle={`${p.rssi ?? '?'} dBm · ${p.id}${p.name && p.vendor ? ` · ${p.vendor}` : ''}`}
                right={<Badge label={p.identified ? 'Supported' : 'Unknown'} tone={p.identified ? 'success' : 'neutral'} />}
                onPress={() => setSelected(p)}
              />
            ))}
            {!showUnnamed && !found.some((p) => p.name) ? (
              <Text variant="caption" muted style={{ paddingVertical: 12 }}>No named devices yet. Turn on “Show unnamed devices” or scan again closer to the machine.</Text>
            ) : null}
          </Card>
        </>
      ) : !scanning ? (
        <EmptyState icon="bluetooth-outline" title="No scan yet" message="Bluetooth must be on and ScentOS needs the Nearby devices permission." />
      ) : null}
      <BottomSheet visible={!!selected} onClose={() => { setSelected(null); setGatt(null); }} title={selected?.name ?? 'Unnamed device'}>
        {selected ? (
          <>
            <KeyValue label="Signal" value={`${selected.rssi ?? '?'} dBm`} />
            <KeyValue label="Address / ID" value={selected.id} mono />
            <KeyValue label="Manufacturer (from advertisement)" value={selected.vendor ?? 'not advertised'} />
            <KeyValue label="Advertised services" value={selected.serviceUuids.join(', ') || 'none'} mono />
            {selected.identified ? (
              <Text variant="caption">Matches {selected.identified.manufacturerCode} {selected.identified.modelCode}.</Text>
            ) : (
              <Text variant="caption" muted>Unsupported manufacturer/model: no verified integration. You can inspect it (read-only) and send a discovery report.</Text>
            )}
            {gatt ? (
              <Card>
                <KeyValue label="Device name (GAP)" value={gatt.deviceName ?? 'not readable'} />
                {gatt.services.map((s) => (
                  <Text key={s.uuid} variant="mono">{`${s.uuid}\n${s.characteristics.map((c) => `  ${c.uuid} [${c.properties.join(',')}]`).join('\n')}`}</Text>
                ))}
              </Card>
            ) : (
              <Button title="Inspect services (read-only)" kind="secondary" loading={busy} onPress={doInspect} />
            )}
            <Input label="Notes (brand, model, where it is)" value={notes} onChangeText={setNotes} />
            <Button title="Submit discovery report" loading={busy} onPress={submitReport} />
          </>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}
