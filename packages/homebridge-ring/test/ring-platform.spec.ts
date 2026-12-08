import { EventEmitter } from 'node:events'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BehaviorSubject } from 'rxjs'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest'
import type { RingDevice } from 'ring-client-api'
import {
  RingApi,
  RingCamera,
  RingDeviceCategory,
  RingDeviceType,
} from 'ring-client-api'
import type { API, Logging, PlatformAccessory as HBAccessory } from 'homebridge'
import { RingPlatform } from '../ring-platform.ts'
import type * as ConfigModule from '../config.ts'
import { configContainsToken, tokenFingerprint } from '../config.ts'
import {
  createPlatformAccessory,
  createRingDevice,
  hap,
  mockLocation,
  PlatformAccessory,
} from './harness.ts'

const contact = () =>
    createRingDevice({
      zid: 'contact',
      name: 'Front Door',
      deviceType: RingDeviceType.ContactSensor,
    }),
  outlet = () =>
    createRingDevice({
      zid: 'outlet',
      name: 'Lamp',
      deviceType: RingDeviceType.Switch,
      categoryId: RingDeviceCategory.Outlets,
    }),
  panel = () =>
    createRingDevice({
      zid: 'panel',
      name: 'Alarm',
      deviceType: RingDeviceType.SecurityPanel,
    })

function fakeLocation(devices: RingDevice[], { supportsModes = false } = {}) {
  return {
    ...mockLocation(),
    cameras: [],
    chimes: [],
    intercoms: [],
    getDevices: () => Promise.resolve(devices),
    supportsLocationModeSwitching: vi.fn(() => Promise.resolve(supportsModes)),
    onLocationMode: new BehaviorSubject('disarmed'),
    getLocationMode: vi.fn(() => Promise.resolve({ mode: 'disarmed' })),
  }
}

vi.mock('../camera.ts', () => ({
  Camera: class {
    initBase() {}
  },
}))

vi.mock('../config.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfigModule>()
  return { ...actual, configContainsToken: vi.fn(actual.configContainsToken) }
})

describe('RingPlatform', () => {
  let storagePath: string,
    configPath: string,
    getLocations: MockInstance<RingApi['getLocations']>,
    locations: ReturnType<typeof fakeLocation>[],
    homebridge: EventEmitter & {
      user: { storagePath: () => string; configPath: () => string }
      platformAccessory: typeof PlatformAccessory
      registerPlatformAccessories: ReturnType<typeof vi.fn>
      unregisterPlatformAccessories: ReturnType<typeof vi.fn>
      publishExternalAccessories: ReturnType<typeof vi.fn>
    },
    log: Record<'info' | 'warn' | 'error' | 'debug', ReturnType<typeof vi.fn>>

  beforeEach(() => {
    storagePath = mkdtempSync(join(tmpdir(), 'homebridge-ring-'))
    configPath = join(storagePath, 'config.json')
    writeFileSync(configPath, '{"refreshToken":"old-token"}')

    locations = []
    getLocations = vi
      .spyOn(RingApi.prototype, 'getLocations')
      .mockImplementation(() => Promise.resolve(locations as any))

    homebridge = Object.assign(new EventEmitter(), {
      user: { storagePath: () => storagePath, configPath: () => configPath },
      platformAccessory: PlatformAccessory,
      registerPlatformAccessories: vi.fn(),
      unregisterPlatformAccessories: vi.fn(),
      publishExternalAccessories: vi.fn(),
    })
    log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })

  afterEach(() => {
    getLocations.mock.contexts.forEach((api) => (api as RingApi).disconnect())
    vi.restoreAllMocks()
    rmSync(storagePath, { recursive: true, force: true })
  })

  function createPlatform(config: Record<string, unknown> = {}) {
    return new RingPlatform(
      log as unknown as Logging,
      { refreshToken: 'old-token', disableLogs: true, ...config } as any,
      homebridge as unknown as API,
    )
  }

  function registeredNames() {
    return homebridge.registerPlatformAccessories.mock.calls.flatMap((call) =>
      (call[2] as HBAccessory[]).map((a) => a.displayName),
    )
  }

  it('warns instead of connecting when no refreshToken is configured', () => {
    createPlatform({ refreshToken: undefined })
    homebridge.emit('didFinishLaunching')

    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Plugin is not configured'),
    )
    expect(RingApi.prototype.getLocations).not.toHaveBeenCalled()
  })

  it('logs one plain error at startup when config.json is not writable, and carries on', async () => {
    chmodSync(configPath, 0o444)
    createPlatform()
    homebridge.emit('didFinishLaunching')
    await vi.waitFor(() => expect(getLocations).toHaveBeenCalled())

    expect(log.error).toHaveBeenCalledTimes(1)
    const message = String(log.error.mock.calls[0][0])
    expect(message).toContain(configPath)
    expect(message).toContain('not writable')
    expect(message).toContain('Docker')
  })

  it('does not warn at startup when config.json is writable, and logs the token fingerprint', async () => {
    createPlatform()
    homebridge.emit('didFinishLaunching')
    await vi.waitFor(() => expect(getLocations).toHaveBeenCalled())

    expect(log.error).not.toHaveBeenCalled()
    const lines = log.info.mock.calls.map((c) => String(c[0]))
    expect(lines).toContain(
      `Using the Ring login token saved in config.json (fingerprint ${tokenFingerprint('old-token')})`,
    )
    expect(lines.join('\n')).not.toContain('old-token')
  })

  it('logs the fingerprint when a rotated token is saved, never the token', async () => {
    await createPlatform().connectToApi()
    ;(
      getLocations.mock.contexts[0] as any
    ).restClient.onRefreshTokenUpdated.next({
      newRefreshToken: 'secret-new-token',
    })

    expect(log.info).toHaveBeenCalledWith(
      `Ring login token saved to config.json (fingerprint ${tokenFingerprint('secret-new-token')})`,
    )
    expect(JSON.stringify(log.info.mock.calls)).not.toContain(
      'secret-new-token',
    )
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('warns when the new token is not in config.json after saving', async () => {
    await createPlatform().connectToApi()
    // As if something outside the plugin put the old file back
    vi.mocked(configContainsToken).mockReturnValueOnce(false)
    ;(
      getLocations.mock.contexts[0] as any
    ).restClient.onRefreshTokenUpdated.next({ newRefreshToken: 'new-token' })

    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('is not in config.json when read back'),
    )
  })

  describe('token backup in .ring.json', () => {
    const backupPath = () => join(storagePath, '.ring.json'),
      rotate = (newRefreshToken: string) =>
        (
          getLocations.mock.contexts[0] as any
        ).restClient.onRefreshTokenUpdated.next({ newRefreshToken }),
      startToken = () =>
        (getLocations.mock.contexts[0] as any).restClient.refreshToken

    function writeBackup(backup: Record<string, unknown>) {
      writeFileSync(
        backupPath(),
        JSON.stringify({ systemId: 'sys', ...backup }),
      )
    }

    async function start() {
      createPlatform()
      homebridge.emit('didFinishLaunching')
      await vi.waitFor(() => expect(getLocations).toHaveBeenCalled())
    }

    it('starts with the newer backup token when config.json still has the replaced one', async () => {
      writeBackup({
        refreshToken: 'token-c',
        replacedRefreshToken: 'old-token',
      })
      await start()

      expect(startToken()).toBe('token-c')
      expect(readFileSync(configPath, 'utf8')).toBe(
        '{"refreshToken":"token-c"}',
      )
      const lines = log.info.mock.calls.map((c) => String(c[0])).join('\n')
      expect(lines).toContain('using the newer backup')
      expect(lines).toContain(tokenFingerprint('token-c'))
      expect(lines).not.toContain('token-c')
      expect(lines).not.toContain('old-token')
    })

    it('still starts with the newer token when config.json cannot be updated', async () => {
      writeBackup({
        refreshToken: 'token-c',
        replacedRefreshToken: 'old-token',
      })
      rmSync(configPath)
      mkdirSync(configPath) // reading it as a file now fails
      await start()

      expect(startToken()).toBe('token-c')
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('config.json could not be updated'),
      )
    })

    it('does nothing when the backup does not replace the configured token', async () => {
      writeBackup({
        refreshToken: 'token-c',
        replacedRefreshToken: 'some-other-token',
      })
      await start()

      expect(startToken()).toBe('old-token')
      expect(readFileSync(configPath, 'utf8')).toBe(
        '{"refreshToken":"old-token"}',
      )
    })

    it('ignores a corrupt backup, logs it once and carries on', async () => {
      writeFileSync(backupPath(), '{not json')
      await start()

      expect(startToken()).toBe('old-token')
      expect(
        log.warn.mock.calls.filter((c) => String(c[0]).includes('.ring.json')),
      ).toHaveLength(1)
    })

    it('ignores a backup with the wrong kind of values', async () => {
      writeBackup({ refreshToken: 5, replacedRefreshToken: 'old-token' })
      await start()

      expect(startToken()).toBe('old-token')
      expect(log.warn).toHaveBeenCalledTimes(1)
    })

    it('saves the newest token and the one it replaced, readable only by the owner, keeping the system id', async () => {
      await createPlatform().connectToApi()
      const systemId = JSON.parse(readFileSync(backupPath(), 'utf8')).systemId
      rotate('token-b')

      expect(JSON.parse(readFileSync(backupPath(), 'utf8'))).toEqual({
        systemId,
        refreshToken: 'token-b',
        replacedRefreshToken: 'old-token',
      })
      expect(statSync(backupPath()).mode & 0o777).toBe(0o600)
    })

    it('keeps the backup even when config.json cannot be written', async () => {
      await createPlatform().connectToApi()
      rmSync(configPath)
      mkdirSync(configPath)
      rotate('token-b')

      expect(JSON.parse(readFileSync(backupPath(), 'utf8'))).toMatchObject({
        refreshToken: 'token-b',
        replacedRefreshToken: 'old-token',
      })
    })
  })

  it('logs one plain instruction when Ring rejects the saved token', async () => {
    getLocations.mockRejectedValue(
      new Error('Refresh token is not valid. Unable to authenticate'),
    )
    createPlatform()
    homebridge.emit('didFinishLaunching')
    await vi.waitFor(() => expect(log.error).toHaveBeenCalled())

    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Generate New Refresh Token'),
    )
  })

  it('retries when Ring answers with a server error and retryConnectMinutes is set', async () => {
    vi.useFakeTimers()
    try {
      const serverError = Object.assign(new Error(''), {
        response: { status: 503 },
      })
      getLocations
        .mockRejectedValueOnce(serverError)
        .mockRejectedValueOnce(
          new Error('Failed to refresh Ring access token (HTTP 502)'),
        )
        .mockResolvedValue([] as any)
      createPlatform({ retryConnectMinutes: 5 })
      homebridge.emit('didFinishLaunching')

      await vi.advanceTimersByTimeAsync(0)
      expect(getLocations).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(60_000) // first wait: 1 minute
      expect(getLocations).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(2 * 60_000) // second wait: 2 minutes
      expect(getLocations).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts a retry from the token the failed attempt already saved', async () => {
    vi.useFakeTimers()
    try {
      getLocations
        .mockImplementationOnce(function (this: any) {
          this.restClient.onRefreshTokenUpdated.next({
            newRefreshToken: 'rotated-token',
          })
          return Promise.reject(
            Object.assign(new Error(''), { response: { status: 500 } }),
          )
        })
        .mockResolvedValue([] as any)
      createPlatform({ retryConnectMinutes: 5 })
      homebridge.emit('didFinishLaunching')

      await vi.advanceTimersByTimeAsync(60_000)
      expect(getLocations).toHaveBeenCalledTimes(2)
      expect(readFileSync(configPath, 'utf8')).toBe(
        '{"refreshToken":"rotated-token"}',
      )
      const retryApi = getLocations.mock.contexts[1] as any
      expect(retryApi.restClient.refreshToken).toBe('rotated-token')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not retry when retryConnectMinutes is not set', async () => {
    vi.useFakeTimers()
    try {
      getLocations.mockRejectedValue(new Error('getaddrinfo ENOTFOUND x'))
      createPlatform()
      homebridge.emit('didFinishLaunching')
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(getLocations).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('never retries when Ring rejects the token', async () => {
    vi.useFakeTimers()
    try {
      getLocations.mockRejectedValue(
        new Error('Refresh token is not valid. Unable to authenticate'),
      )
      createPlatform({ retryConnectMinutes: 5 })
      homebridge.emit('didFinishLaunching')
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(getLocations).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('connects on didFinishLaunching and registers routed accessories', async () => {
    locations = [
      fakeLocation([
        contact(),
        outlet(),
        createRingDevice({
          zid: 'adapter',
          name: 'Adapter',
          deviceType: RingDeviceType.ZWaveAdapter,
        }),
        createRingDevice({
          zid: 'disabled',
          name: 'Disabled Zone',
          deviceType: RingDeviceType.ContactSensor,
          status: 'disabled',
        }),
      ]),
    ]
    createPlatform()
    homebridge.emit('didFinishLaunching')

    await vi.waitFor(() =>
      expect(homebridge.registerPlatformAccessories).toHaveBeenCalledTimes(1),
    )
    expect(registeredNames()).toEqual(['Front Door', 'Lamp'])

    const [, , [frontDoor, lamp]] =
      homebridge.registerPlatformAccessories.mock.calls[0]
    expect(frontDoor.UUID).toBe(hap.uuid.generate('contact'))
    expect(frontDoor.getService(hap.Service.ContactSensor)).toBeDefined()
    expect(lamp.getService(hap.Service.Outlet)).toBeDefined()
    expect(homebridge.unregisterPlatformAccessories).not.toHaveBeenCalled()
  })

  it('adds Panic Buttons and location mode accessories only when enabled', async () => {
    locations = [fakeLocation([panel()], { supportsModes: true })]
    await createPlatform().connectToApi()
    expect(registeredNames()).toEqual(['Alarm', 'Home Mode'])

    homebridge.registerPlatformAccessories.mockClear()
    locations = [fakeLocation([panel()], { supportsModes: true })]
    await createPlatform({
      showPanicButtons: true,
      locationModePollingSeconds: 0,
    }).connectToApi()
    expect(registeredNames()).toEqual(['Alarm', 'Panic Buttons'])
    expect(locations[0].supportsLocationModeSwitching).not.toHaveBeenCalled()
  })

  it.each([
    [
      { hideDeviceIds: [hap.uuid.generate('contact')] },
      ['Lamp', 'All Lights', 'Path Light'],
    ],
    [{ onlyDeviceTypes: [RingDeviceType.ContactSensor] }, ['Front Door']],
    [
      { onlyDeviceTypes: [] },
      ['Front Door', 'Lamp', 'All Lights', 'Path Light'],
    ],
    [{ hideLightGroups: true }, ['Front Door', 'Lamp', 'Path Light']],
  ])('applies config filter %j', async (config, expected) => {
    locations = [
      fakeLocation([
        contact(),
        outlet(),
        createRingDevice({
          zid: 'group',
          name: 'All Lights',
          deviceType: RingDeviceType.BeamsLightGroupSwitch,
          groupId: 'group-1',
        }),
        createRingDevice({
          zid: 'beam',
          name: 'Path Light',
          deviceType: RingDeviceType.BeamsSwitch,
        }),
      ]),
    ]
    await createPlatform(config).connectToApi()
    expect(registeredNames()).toEqual(expected)
  })

  it('reuses cached accessories, prunes their unused services, and removes stale ones', async () => {
    const platform = createPlatform(),
      cachedContact = createPlatformAccessory('Front Door', 'contact'),
      staleAccessory = createPlatformAccessory('Removed Device', 'removed')
    cachedContact.addService(hap.Service.Lightbulb, 'Leftover')
    platform.configureAccessory(cachedContact)
    platform.configureAccessory(staleAccessory)

    locations = [fakeLocation([contact(), outlet()])]
    await platform.connectToApi()

    expect(registeredNames()).toEqual(['Lamp'])
    expect(cachedContact.getService(hap.Service.ContactSensor)).toBeDefined()
    expect(cachedContact.getService(hap.Service.Lightbulb)).toBeUndefined()
    expect(homebridge.unregisterPlatformAccessories).toHaveBeenCalledWith(
      'homebridge-ring',
      'Ring',
      [staleAccessory],
    )
  })

  it('persists refreshed tokens to the homebridge config', async () => {
    await createPlatform().connectToApi()
    const onRefreshTokenUpdated = (getLocations.mock.contexts[0] as any)
      .restClient.onRefreshTokenUpdated

    // Re-announcing the token already saved should not touch the config
    onRefreshTokenUpdated.next({ newRefreshToken: 'old-token' })
    expect(readFileSync(configPath, 'utf8')).toBe(
      '{"refreshToken":"old-token"}',
    )

    // Two rotations in a row: each replaces the last token we saved
    onRefreshTokenUpdated.next({ newRefreshToken: 'first-token' })
    onRefreshTokenUpdated.next({
      oldRefreshToken: 'first-token',
      newRefreshToken: 'new-token',
    })
    expect(readFileSync(configPath, 'utf8')).toBe(
      '{"refreshToken":"new-token"}',
    )
  })

  it('replaces every copy of the old token in config.json', async () => {
    writeFileSync(
      configPath,
      '{"platforms":[{"refreshToken":"old-token"},{"refreshToken":"old-token","x":"old-token"}]}',
    )
    await createPlatform().connectToApi()
    ;(
      getLocations.mock.contexts[0] as any
    ).restClient.onRefreshTokenUpdated.next({ newRefreshToken: 'new-token' })

    const saved = readFileSync(configPath, 'utf8')
    expect(saved).not.toContain('old-token')
    expect(saved.split('new-token')).toHaveLength(4)
  })

  it('still warns when the old token is not in config.json at all', async () => {
    writeFileSync(configPath, '{"refreshToken":"something-else"}')
    await createPlatform().connectToApi()
    ;(
      getLocations.mock.contexts[0] as any
    ).restClient.onRefreshTokenUpdated.next({ newRefreshToken: 'new-token' })

    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Could not find the previous refresh token'),
    )
    expect(readFileSync(configPath, 'utf8')).toBe(
      '{"refreshToken":"something-else"}',
    )
  })

  it('saves rotated tokens even when device discovery fails', async () => {
    getLocations.mockImplementation(function (this: any) {
      this.restClient.onRefreshTokenUpdated.next({
        newRefreshToken: 'rotated-token',
      })
      return Promise.reject(new Error('discovery failed'))
    })

    await expect(createPlatform().connectToApi()).rejects.toThrow(
      'discovery failed',
    )
    expect(readFileSync(configPath, 'utf8')).toBe(
      '{"refreshToken":"rotated-token"}',
    )
  })

  it('logs instead of throwing when config.json cannot be written', async () => {
    await createPlatform().connectToApi()
    const onRefreshTokenUpdated = (getLocations.mock.contexts[0] as any)
      .restClient.onRefreshTokenUpdated
    rmSync(configPath)
    mkdirSync(configPath) // reading it as a file now fails

    expect(() =>
      onRefreshTokenUpdated.next({ newRefreshToken: 'new-token' }),
    ).not.toThrow()
    expect(log.error).toHaveBeenCalled()
  })

  it('logs one plain line when Ring cannot be reached', async () => {
    getLocations.mockRejectedValue(
      Object.assign(new Error('getaddrinfo ENOTFOUND ring.com'), {
        code: 'ENOTFOUND',
      }),
    )
    createPlatform()
    homebridge.emit('didFinishLaunching')
    await vi.waitFor(() => expect(log.error).toHaveBeenCalled())

    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledWith(
      'Ring could not be reached; devices will show No Response until Homebridge restarts.',
    )
  })

  it('still logs the raw error for unknown connect failures', async () => {
    getLocations.mockRejectedValue(new Error('something odd'))
    createPlatform()
    homebridge.emit('didFinishLaunching')
    await vi.waitFor(() => expect(log.error).toHaveBeenCalledTimes(2))
    expect(log.error).toHaveBeenCalledWith('Error connecting to API')
  })

  it('says why an accessory is hidden', async () => {
    locations = [
      fakeLocation([
        contact(),
        createRingDevice({
          zid: 'odd',
          name: 'Odd Device',
          deviceType: 'made-up.type' as RingDeviceType,
        }),
      ]),
    ]
    await createPlatform({
      disableLogs: false,
      hideDeviceIds: [hap.uuid.generate('contact')],
    }).connectToApi()
    const lines = log.info.mock.calls.map((c) => String(c[0]))

    expect(lines).toContainEqual(
      expect.stringMatching(
        /Hidden accessory .*Front Door.*hidden by your settings/,
      ),
    )
    expect(lines).toContainEqual(
      expect.stringMatching(
        /Hidden accessory .*Odd Device.*not supported by this plugin/,
      ),
    )
  })

  it('tells the user to pair a configured camera in the Home app', async () => {
    const camera = Object.create(RingCamera.prototype, {
      id: { value: 1002 },
      name: { value: 'Garage Cam' },
      deviceType: { value: 'stickup_cam_mini' },
    })
    locations = [{ ...fakeLocation([]), cameras: [camera] } as any]
    await createPlatform({ disableLogs: false }).connectToApi()
    const lines = log.info.mock.calls.map((c) => String(c[0]))

    expect(lines).toContainEqual(expect.stringContaining('Configured camera'))
    expect(lines).toContainEqual(
      expect.stringMatching(
        /Garage Cam is a separate accessory.*Home app.*setup code/,
      ),
    )
  })
})
