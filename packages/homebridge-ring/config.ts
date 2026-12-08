import type { AlarmMode, RingApiOptions } from 'ring-client-api'
import { accessSync, constants, readFileSync, writeFileSync } from 'fs'
import type { API } from 'homebridge'
import { createHash, randomBytes } from 'crypto'
import { join } from 'path'

const systemIdFileName = '.ring.json'
export const controlCenterDisplayName = 'homebridge-ring'

export interface CameraOverride {
  deviceId: string
  hideLight?: boolean
  hideSirenSwitch?: boolean
  hideMotionSensor?: boolean
  hideDoorbellSwitch?: boolean
  hideInHomeDoorbellSwitch?: boolean
}

export interface RingPlatformConfig extends RingApiOptions {
  alarmOnEntryDelay?: boolean
  beamDurationSeconds?: number
  ffmpegPath?: string
  hideLightGroups?: boolean
  hideDoorbellSwitch?: boolean
  hideCameraLight?: boolean
  hideCameraMotionSensor?: boolean
  hideCameraSirenSwitch?: boolean
  hideInHomeDoorbellSwitch?: boolean
  hideAlarmSirenSwitch?: boolean
  hideDeviceIds?: string[]
  cameraOverrides?: CameraOverride[]
  nightModeBypassFor: AlarmMode
  onlyDeviceTypes?: string[]
  showPanicButtons?: boolean
  disableLogs?: boolean
  retryConnectMinutes?: number
}

export function updateHomebridgeConfig(
  homebridge: API,
  update: (config: string) => string,
) {
  const configPath = homebridge.user.configPath(),
    config = readFileSync(configPath).toString(),
    updatedConfig = update(config)

  if (config !== updatedConfig) {
    writeFileSync(configPath, updatedConfig)
    return true
  }

  return false
}

/**
 * A short label for a token that is safe to put in logs: the first 8 characters
 * of its SHA-256 hash. It cannot be turned back into the token.
 */
export function tokenFingerprint(token: string) {
  return createHash('sha256').update(token).digest('hex').slice(0, 8)
}

/** True when config.json can be written to, so a new Ring token can be saved. */
export function isConfigWritable(homebridge: API) {
  try {
    accessSync(homebridge.user.configPath(), constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** Re-reads config.json from disk and says whether the given token is in it. */
export function configContainsToken(homebridge: API, token: string) {
  try {
    return readFileSync(homebridge.user.configPath()).toString().includes(token)
  } catch {
    return false
  }
}

function createSystemId() {
  return createHash('sha256').update(randomBytes(32)).digest('hex')
}

interface RingContext {
  systemId: string
}

export function getSystemId(homebridgeStoragePath: string) {
  const filePath = join(homebridgeStoragePath, systemIdFileName)

  try {
    const ringContext: RingContext = JSON.parse(
      readFileSync(filePath).toString(),
    )
    if (ringContext.systemId) {
      return ringContext.systemId
    }
  } catch {
    // expect errors if file doesn't exist or is in a bad format
  }

  const systemId = createSystemId(),
    ringContext: RingContext = { systemId }

  writeFileSync(filePath, JSON.stringify(ringContext))

  return systemId
}

/**
 * The device identity every Ring login from this plugin must use, so that the
 * 'send code' and 'enter code' steps look like the same device to Ring.
 */
export function loginIdentity(homebridgeStoragePath?: string) {
  return {
    controlCenterDisplayName,
    systemId: homebridgeStoragePath
      ? getSystemId(homebridgeStoragePath)
      : undefined,
  }
}

export const debug = process.env.RING_DEBUG === 'true'
