import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { log } from './logger';

/**
 * LOCAL notifications only. Remote push is NOT configured (it needs FCM/APNs credentials),
 * so alerts are delivered while the app is running and connected to the realtime channel.
 */
let ready: Promise<boolean> | null = null;

export function setupLocalNotifications(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      try {
        Notifications.setNotificationHandler({
          handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
        });
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('alerts', { name: 'Device alerts', importance: Notifications.AndroidImportance.HIGH });
        }
        const current = await Notifications.getPermissionsAsync();
        const granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
        return granted;
      } catch (e) {
        log('warn', `notifications unavailable: ${(e as Error).message}`);
        return false;
      }
    })();
  }
  return ready;
}

export async function presentLocalNotification(title: string, body: string) {
  if (!(await setupLocalNotifications())) return;
  await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null }).catch((e) => log('warn', `notify failed: ${e.message}`));
}
