import { Capacitor, registerPlugin } from '@capacitor/core'

type PermissionResult = { granted: boolean }

interface LocalNetworkPermissionPlugin {
  checkPermission(): Promise<PermissionResult>
  requestPermission(): Promise<PermissionResult>
  openAppSettings(): Promise<void>
}

const LocalNetworkPermission = registerPlugin<LocalNetworkPermissionPlugin>('LocalNetworkPermission')

export async function requestLocalNetworkPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return true
  const current = await LocalNetworkPermission.checkPermission()
  if (current.granted) return true
  const requested = await LocalNetworkPermission.requestPermission()
  return requested.granted
}

export async function openLocalNetworkAppSettings(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await LocalNetworkPermission.openAppSettings()
  }
}
