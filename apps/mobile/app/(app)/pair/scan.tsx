import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { parsePairingQr } from '@scent/validation';
import { PairSuccess } from '../../../src/components/PairSuccess';
import { Banner, Button, EmptyState, Header, LoadingState, Screen } from '../../../src/components/ui';
import { usePair } from '../../../src/features/pairing';
import { useTheme } from '../../../src/theme';

export default function ScanQr() {
  const router = useRouter();
  const t = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const { result, error, busy, pair, reset } = usePair();
  const [invalid, setInvalid] = useState(false);
  const handled = useRef(false);

  const onScan = async ({ data }: { data: string }) => {
    if (handled.current || busy) return;
    handled.current = true;
    if (!parsePairingQr(data)) {
      setInvalid(true);
      setTimeout(() => (handled.current = false), 1500);
      return;
    }
    setInvalid(false);
    const r = await pair({ qr: data });
    if (!r) setTimeout(() => (handled.current = false), 1500);
  };

  return (
    <Screen scroll={!!result || !permission?.granted}>
      <Header title="Scan pairing code" back={() => router.back()} />
      {result ? (
        <PairSuccess result={result} />
      ) : !permission ? (
        <LoadingState />
      ) : !permission.granted ? (
        <EmptyState
          icon="camera-outline"
          title="Camera access needed"
          message={permission.canAskAgain ? 'Allow camera access to scan the QR code on your device.' : 'Camera access was denied. Enable it in system settings, or enter the serial number instead.'}
          action={permission.canAskAgain ? <Button title="Allow camera" onPress={requestPermission} /> : <Button title="Enter serial instead" kind="secondary" onPress={() => router.replace('/(app)/pair/manual')} />}
        />
      ) : (
        <>
          {error ? <Banner tone="danger" title={error.title} message={error.message} action={<Button title="Scan again" compact kind="secondary" onPress={() => { reset(); handled.current = false; }} />} /> : null}
          {invalid ? <Banner tone="warning" title="Not a ScentOS pairing code" message="Point the camera at the device’s pairing QR code." /> : null}
          <View style={{ flex: 1, minHeight: 360, borderRadius: t.radius.lg, overflow: 'hidden', backgroundColor: '#000' }}>
            <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={busy || result ? undefined : onScan} />
          </View>
          {busy ? <LoadingState label="Pairing and testing connection…" /> : null}
          <Button title="Enter serial number instead" kind="ghost" onPress={() => router.replace('/(app)/pair/manual')} />
        </>
      )}
    </Screen>
  );
}
