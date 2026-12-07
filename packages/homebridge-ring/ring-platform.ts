import {
  RingApi,
  RingCamera,
  RingChime,
  RingDevice,
  RingDeviceCategory,
  RingDeviceType,
  RingIntercom,
} from 'ring-client-api'
import { hap } from './hap.ts'
import type {
  API,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
} from 'homebridge'
import { SecurityPanel } from './security-panel.ts'
import { Chime } from './chime.ts'
import { BrightnessOnly } from './brightness-only.ts'
import { ContactSensor } from './contact-sensor.ts'
import { MotionSensor } from './motion-sensor.ts'
import { Lock } from './lock.ts'
import { SmokeAlarm } from './smoke-alarm.ts'
import { CoAlarm } from './co-alarm.ts'
import { SmokeCoListener } from './smoke-co-listener.ts'
import type { RingPlatformConfig } from './config.ts'
import {
  controlCenterDisplayName,
  debug,
  getSystemId,
  updateHomebridgeConfig,
} from './config.ts'
import { Beam } from './beam.ts'
import { MultiLevelSwitch } from './multi-level-switch.ts'
import { Fan } from './fan.ts'
import { Outlet } from './outlet.ts'
import { Switch } from './switch.ts'
import { Camera } from './camera.ts'
import { PanicButtons } from './panic-buttons.ts'
import type { RefreshTokenAuth } from 'ring-client-api/rest-client'
import { logInfo, useLogger } from 'ring-client-api/util'
import type { BaseAccessory } from './base-accessory.ts'
import { FloodFreezeSensor } from './flood-freeze-sensor.ts'
import { FreezeSensor } from './freeze-sensor.ts'
import { TemperatureSensor } from './temperature-sensor.ts'
import { WaterSensor } from './water-sensor.ts'
import { LocationModeSwitch } from './location-mode-switch.ts'
import { Thermostat } from './thermostat.ts'
import { UnknownZWaveSwitchSwitch } from './unknown-zwave-switch.ts'
import { Intercom } from './intercom.ts'
import { Valve } from './valve.ts'

const ignoreHiddenDeviceTypes: string[] = [
  RingDeviceType.RingNetAdapter,
  RingDeviceType.ZigbeeAdapter,
  RingDeviceType.CodeVault,
  RingDeviceType.SecurityAccessCode,
  RingDeviceType.ZWaveAdapter,
  RingDeviceType.ZWaveExtender,
  RingDeviceType.BeamsDevice,
  RingDeviceType.PanicButton,
]

export const platformName = 'Ring'
export const pluginName = 'homebridge-ring'

export function getAccessoryClass(
  device: RingDevice,
): (new (...args: any[]) => BaseAccessory<RingDevice>) | null {
  const { deviceType } = device

  if (device.data.status === 'disabled') {
    return null
  }

  switch (deviceType) {
    case RingDeviceType.ContactSensor:
    case RingDeviceType.RetrofitZone:
    case RingDeviceType.TiltSensor:
    case RingDeviceType.GlassbreakSensor:
      return ContactSensor
    case RingDeviceType.MotionSensor:
      return MotionSensor
    case RingDeviceType.FloodFreezeSensor:
      return FloodFreezeSensor
    case RingDeviceType.FreezeSensor:
      return FreezeSensor
    case RingDeviceType.SecurityPanel:
      return SecurityPanel
    case RingDeviceType.BaseStation:
    case RingDeviceType.BaseStationPro:
    case RingDeviceType.Keypad:
      return BrightnessOnly
    case RingDeviceType.SmokeAlarm:
      return SmokeAlarm
    case RingDeviceType.CoAlarm:
      return CoAlarm
    case RingDeviceType.SmokeCoListener:
    case RingDeviceType.KiddeSmokeCoAlarm:
      return SmokeCoListener
    case RingDeviceType.BeamsMotionSensor:
    case RingDeviceType.BeamsSwitch:
    case RingDeviceType.BeamsMultiLevelSwitch:
    case RingDeviceType.BeamsTransformerSwitch:
    case RingDeviceType.BeamsLightGroupSwitch:
      return Beam
    case RingDeviceType.MultiLevelSwitch:
      return device instanceof RingDevice &&
        device.categoryId === RingDeviceCategory.Fans
        ? Fan
        : MultiLevelSwitch
    case RingDeviceType.MultiLevelBulb:
      return MultiLevelSwitch
    case RingDeviceType.Switch:
      return device instanceof RingDevice &&
        device.categoryId === RingDeviceCategory.Outlets
        ? Outlet
        : Switch
    case RingDeviceType.TemperatureSensor:
      return TemperatureSensor
    case RingDeviceType.WaterSensor:
      return WaterSensor
    case RingDeviceType.Thermostat:
      return Thermostat
    case RingDeviceType.WaterValve:
      return Valve
    case RingDeviceType.UnknownZWave:
      return UnknownZWaveSwitchSwitch
  }

  if (/^lock($|\.)/.test(deviceType)) {
    return Lock
  }

  if (deviceType === RingDeviceType.Sensor) {
    // Generic sensor that could be any type of sensor, but should at least have `faulted`
    if (device.name.toLowerCase().includes('motion')) {
      return MotionSensor
    }
    return ContactSensor
  }

  return null
}

function isRingUnreachableError(e: any) {
  return (
    /ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|Response code 5\d\d|\(HTTP 5\d\d\)/.test(
      `${String(e?.message ?? e)} ${e?.code ?? ''} ${e?.cause?.code ?? ''}`,
    ) ||
    /^5\d\d$/.test(
      String(e?.response?.statusCode ?? e?.response?.status ?? e?.status ?? ''),
    )
  )
}

export class RingPlatform implements DynamicPlatformPlugin {
  private readonly homebridgeAccessories: {
    [uuid: string]: PlatformAccessory
  } = {}

  public log
  public config
  public api

  constructor(
    log: Logging,
    config: PlatformConfig & RingPlatformConfig & RefreshTokenAuth,
    api: API,
  ) {
    this.log = log
    this.config = config
    this.api = api

    if (!config.disableLogs) {
      useLogger({
        logInfo(...m) {
          log.info(m.join(' '))
        },
        logError(message) {
          log.error(message)
        },
      })
    }

    if (!config) {
      logInfo('No configuration found for platform Ring')
      return
    }

    config.cameraStatusPollingSeconds = config.cameraStatusPollingSeconds ?? 20
    config.locationModePollingSeconds = config.locationModePollingSeconds ?? 20

    this.api.on('shutdown', () => {
      this.shuttingDown = true
    })

    this.api.on('didFinishLaunching', () => {
      this.log.debug('didFinishLaunching')
      if (config.refreshToken) {
        this.connectWithRetry().catch((e) => this.log.error(e))
      } else {
        this.log.warn(
          'Plugin is not configured. Visit https://github.com/dgreif/ring/tree/main/packages/homebridge-ring#homebridge-configuration for more information.',
        )
      }
    })

    this.homebridgeAccessories = {}
  }

  configureAccessory(accessory: PlatformAccessory) {
    logInfo(
      `Configuring cached accessory ${accessory.UUID} ${accessory.displayName}`,
    )
    this.log.debug('%j', accessory)
    this.homebridgeAccessories[accessory.UUID] = accessory
  }

  private shuttingDown = false

  private handleConnectError(e: any) {
    const message = String(e?.message ?? e)
    if (/refresh token is not valid|corrupted/i.test(message)) {
      this.log.error(
        'Ring rejected the saved refresh token. Open the Ring plugin settings in Homebridge, click "Generate New Refresh Token", save, and restart Homebridge. See https://github.com/dgreif/ring/wiki/Refresh-Tokens',
      )
      return
    }
    if (isRingUnreachableError(e)) {
      this.log.error(
        this.config.retryConnectMinutes
          ? 'Ring could not be reached. Will keep trying.'
          : 'Ring could not be reached; devices will show No Response until Homebridge restarts.',
      )
      return
    }
    this.log.error('Error connecting to API')
    this.log.error(e)
  }

  /**
   * Connects to Ring. When `retryConnectMinutes` is set (default off) and Ring
   * cannot be reached on the very first request (before any accessory exists),
   * tries again with a growing wait, capped at that many minutes.
   */
  private async connectWithRetry() {
    const maxWaitMinutes = Math.max(0, this.config.retryConnectMinutes ?? 0)
    let waitMinutes = 1

    for (;;) {
      try {
        await this.connectToApi()
        return
      } catch (e: any) {
        this.handleConnectError(e)
        if (!maxWaitMinutes || !e?.safeToRetry || this.shuttingDown) {
          return
        }
        const wait = Math.min(waitMinutes, maxWaitMinutes)
        this.log.info(`Retrying the Ring connection in ${wait} minute(s)`)
        await new Promise((resolve) => {
          setTimeout(resolve, wait * 60_000).unref()
        })
        if (this.shuttingDown) {
          return
        }
        waitMinutes *= 2
      }
    }
  }

  // The refresh token as it is written in config.json right now. It can fall
  // behind the newest token if a save fails, so it is tracked separately from
  // this.config.refreshToken (the newest token, which a retry starts from).
  private tokenInConfigFile?: string

  private persistRefreshTokens(ringApi: RingApi) {
    this.tokenInConfigFile ??= this.config.refreshToken

    ringApi.onRefreshTokenUpdated.subscribe(({ newRefreshToken }) => {
      const inFile = this.tokenInConfigFile
      if (!inFile || newRefreshToken === inFile) {
        return
      }

      // Always remember the newest token in memory, even if saving it fails
      this.config.refreshToken = newRefreshToken

      try {
        const replaced = updateHomebridgeConfig(this.api, (configContents) =>
          configContents.replace(inFile, newRefreshToken),
        )
        if (replaced) {
          this.tokenInConfigFile = newRefreshToken
        } else {
          this.log.warn(
            'Could not find the previous refresh token in config.json to replace. If Ring stops connecting, generate a new refresh token in the plugin settings.',
          )
        }
      } catch (e) {
        this.log.error(
          'Could not save the refreshed Ring token to config.json. If Ring stops connecting after a restart, generate a new refresh token in the plugin settings.',
        )
        this.log.error(e as any)
      }
    })
  }

  async connectToApi() {
    const { api, config } = this,
      systemId = getSystemId(api.user.storagePath()),
      ringApi = new RingApi({
        controlCenterDisplayName,
        ...config,
        systemId,
      })

    // Save rotated refresh tokens as soon as they appear. Subscribing only after
    // device discovery could lose tokens rotated earlier, or when discovery fails.
    this.persistRefreshTokens(ringApi)

    let locations: Awaited<ReturnType<RingApi['getLocations']>>
    try {
      locations = await ringApi.getLocations()
    } catch (e: any) {
      // Nothing has been built yet, so a later retry is safe
      if (isRingUnreachableError(e)) {
        e.safeToRetry = true
        if (config.retryConnectMinutes) {
          // a retry builds a new RingApi, so close this one first
          try {
            ringApi.disconnect()
          } catch {
            // already disconnected
          }
        }
      }
      throw e
    }

    const cachedAccessoryIds = Object.keys(this.homebridgeAccessories),
      platformAccessories: PlatformAccessory[] = [],
      externalAccessories: PlatformAccessory[] = [],
      activeAccessoryIds: string[] = []

    logInfo('Found the following locations:')

    locations.forEach((location) => {
      logInfo(`  locationId: ${location.id} - ${location.name}`)
    })

    const seenUuids = new Set<string>(),
      locationSummaries: {
        configured: number
        cameras: number
        hidden: number
        unsupported: number
      }[] = []

    await Promise.all(
      locations.map(async (location) => {
        const devices = await location.getDevices(),
          { cameras, chimes, intercoms } = location,
          allDevices = [...devices, ...cameras, ...chimes, ...intercoms],
          securityPanel = devices.find(
            (x) => x.deviceType === RingDeviceType.SecurityPanel,
          ),
          debugPrefix = debug ? 'TEST ' : '',
          hapDevices = allDevices.map((device) => {
            const isCamera = device instanceof RingCamera,
              cameraIdDifferentiator = isCamera ? 'camera' : '', // this forces bridged cameras from old version of the plugin to be seen as "stale"
              AccessoryClass = (
                device instanceof RingCamera
                  ? Camera
                  : device instanceof RingChime
                    ? Chime
                    : device instanceof RingIntercom
                      ? Intercom
                      : getAccessoryClass(device)
              ) as (new (...args: any[]) => BaseAccessory<any>) | null

            return {
              deviceType: device.deviceType as string,
              device: device as any,
              isCamera,
              id: device.id.toString() + cameraIdDifferentiator,
              name: device.name,
              AccessoryClass,
            }
          }),
          hideDeviceIds = config.hideDeviceIds || [],
          onlyDeviceTypes = config.onlyDeviceTypes?.length
            ? config.onlyDeviceTypes
            : undefined

        if (config.showPanicButtons && securityPanel) {
          hapDevices.push({
            deviceType: securityPanel.deviceType,
            device: securityPanel,
            isCamera: false,
            id: securityPanel.id.toString() + 'panic',
            name: 'Panic Buttons',
            AccessoryClass: PanicButtons,
          })
        }

        if (
          config.locationModePollingSeconds &&
          (await location.supportsLocationModeSwitching())
        ) {
          hapDevices.push({
            deviceType: 'location.mode',
            device: location,
            isCamera: false,
            id: location.id + 'mode',
            name: location.name + ' Mode',
            AccessoryClass: LocationModeSwitch,
          })
        }

        logInfo(
          `Configuring ${cameras.length} cameras and ${hapDevices.length} devices for location "${location.name}" - locationId: ${location.id}`,
        )
        const summary = { configured: 0, cameras: 0, hidden: 0, unsupported: 0 }
        locationSummaries.push(summary)
        hapDevices.forEach(
          ({ deviceType, device, isCamera, id, name, AccessoryClass }) => {
            const uuid = hap.uuid.generate(debugPrefix + id),
              displayName = debugPrefix + name
            seenUuids.add(uuid)

            if (!AccessoryClass) {
              summary.unsupported++
              if (!ignoreHiddenDeviceTypes.includes(deviceType)) {
                logInfo(
                  `Hidden accessory ${uuid} ${deviceType} ${displayName}: not supported by this plugin`,
                )
              }
              return
            }

            if (
              (config.hideLightGroups &&
                deviceType === RingDeviceType.BeamsLightGroupSwitch) ||
              hideDeviceIds.includes(uuid) ||
              (onlyDeviceTypes && !onlyDeviceTypes.includes(deviceType))
            ) {
              summary.hidden++
              if (!ignoreHiddenDeviceTypes.includes(deviceType)) {
                logInfo(
                  `Hidden accessory ${uuid} ${deviceType} ${displayName}: hidden by your settings (hideDeviceIds / onlyDeviceTypes / hideLightGroups)`,
                )
              }
              return
            }

            if (isCamera && this.homebridgeAccessories[uuid]) {
              // Camera was previously bridged.  Remove it from the platform so that it can be added as an external accessory
              this.log.warn(
                `Camera ${displayName} was previously bridged. You will need to manually pair it as a new accessory.`,
              )
              this.api.unregisterPlatformAccessories(pluginName, platformName, [
                this.homebridgeAccessories[uuid],
              ])
              delete this.homebridgeAccessories[uuid]
            }

            const cachedAccessory = this.homebridgeAccessories[uuid]

            try {
              const homebridgeAccessory =
                  cachedAccessory ||
                  new api.platformAccessory(
                    displayName,
                    uuid,
                    isCamera
                      ? hap.Categories.CAMERA
                      : hap.Categories.SECURITY_SYSTEM,
                  ),
                accessory = new AccessoryClass(
                  device as any,
                  homebridgeAccessory,
                  config,
                )
              accessory.initBase()

              // Only register a new accessory once its setup has worked, so a
              // broken device never leaves an empty tile behind.
              if (!cachedAccessory) {
                if (isCamera) {
                  logInfo(
                    `Configured camera ${uuid} ${deviceType} ${displayName}`,
                  )
                  logInfo(
                    `Camera ${displayName} is a separate accessory. In the Home app, add it with the Homebridge setup code (Add Accessory, then More options).`,
                  )
                  externalAccessories.push(homebridgeAccessory)
                } else {
                  logInfo(
                    `Adding new accessory ${uuid} ${deviceType} ${displayName}`,
                  )
                  platformAccessories.push(homebridgeAccessory)
                }
              }

              this.homebridgeAccessories[uuid] = homebridgeAccessory
              activeAccessoryIds.push(uuid)
              summary.configured++
              if (isCamera) {
                summary.cameras++
              }
            } catch (e: any) {
              this.log.error(
                `Could not set up ${displayName} (${deviceType}): ${
                  e?.message ?? e
                }; skipping it`,
              )
              // Keep its cached tile so a temporary fault does not remove it
              if (cachedAccessory) {
                activeAccessoryIds.push(uuid)
              }
            }
          },
        )
      }),
    )

    // Log only: help someone whose hideDeviceIds entry never matches anything
    // (a typo, a short Ring id instead of the long id, or a removed device).
    ;(config.hideDeviceIds || [])
      .filter((id) => !seenUuids.has(id))
      .forEach((id) => {
        this.log.warn(
          `hideDeviceIds contains "${id}", which matches no device. Use the long id shown in the "Hidden accessory" or "Configured ..." log lines.`,
        )
      })

    if (platformAccessories.length) {
      api.registerPlatformAccessories(
        pluginName,
        platformName,
        platformAccessories,
      )
    }

    if (externalAccessories.length) {
      api.publishExternalAccessories(pluginName, externalAccessories)
    }

    const staleAccessories = cachedAccessoryIds
      .filter((cachedId) => !activeAccessoryIds.includes(cachedId))
      .map((id) => this.homebridgeAccessories[id])

    // Stale accessories cannot be tied to one location (a cached tile does not
    // record which location it came from), so R is the overall count and the
    // same number is shown on every location's line.
    locationSummaries.forEach(
      ({ configured, cameras, hidden, unsupported }) => {
        logInfo(
          `Ring: ${configured} in HomeKit (${cameras} cameras), ${hidden} hidden by your settings, ${unsupported} not supported, ${staleAccessories.length} removed.`,
        )
      },
    )

    staleAccessories.forEach((staleAccessory) => {
      logInfo(
        `Removing stale cached accessory ${staleAccessory.UUID} ${staleAccessory.displayName}`,
      )
    })

    if (staleAccessories.length) {
      this.api.unregisterPlatformAccessories(
        pluginName,
        platformName,
        staleAccessories,
      )
    }
  }
}
