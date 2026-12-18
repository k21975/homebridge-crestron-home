import { API, Logger, PlatformConfig, PlatformAccessory } from 'homebridge';
import { CrestronHomePlatform } from '../src/platform';
import { CrestronClient, CrestronDevice } from '../src/crestronClient';
import { mockDeep } from 'jest-mock-extended';

const mockedLogger = mockDeep<Logger>();

const mockedAPI: API = {
  hap: {
    uuid: {
      generate: jest.fn().mockReturnValue('test-uuid'),
    },
    Service: {} as any,
    Characteristic: {} as any,
  },
  platformAccessory: jest.fn() as any,
  on: jest.fn(),
  updatePlatformAccessories: jest.fn(),
  registerPlatformAccessories: jest.fn(),
  unregisterPlatformAccessories: jest.fn(),
} as unknown as API;

// Mock the CrestronClient
jest.mock('../src/crestronClient');
const MockedCrestronClient = CrestronClient as jest.MockedClass<typeof CrestronClient>;

const baseConfig: PlatformConfig = {
  crestronHost: 'http://localhost',
  token: 'test_token',
  platform: 'test_platform',
  name: 'Test Platform',
  enabledTypes: ['Light', 'Shade'],
  updateInterval: 60,
};

describe('CrestronHomePlatform', () => {
  let mockCrestronClient: jest.Mocked<CrestronClient>;

  beforeEach(() => {
    jest.clearAllMocks();
    // Create a fresh mock for each test
    mockCrestronClient = {
      getDevices: jest.fn(),
    } as any;
    MockedCrestronClient.mockImplementation(() => mockCrestronClient);
  });

  describe('constructor', () => {
    it('should initialize with correct configuration', () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      
      expect(platform.enabledTypes).toEqual(['Light', 'Shade']);
      expect(platform.updateInterval).toBe(60000); // 60 seconds in milliseconds
      expect(platform.accessories).toEqual([]);
      expect(MockedCrestronClient).toHaveBeenCalledWith('http://localhost', 'test_token', mockedLogger);
    });

    it('should use default update interval when not provided', () => {
      const configWithoutInterval = { ...baseConfig };
      delete configWithoutInterval.updateInterval;
      
      const platform = new CrestronHomePlatform(mockedLogger, configWithoutInterval, mockedAPI);
      
      expect(platform.updateInterval).toBe(30000); // Default 30 seconds
    });

    it('should register didFinishLaunching callback', () => {
      new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      
      expect(mockedAPI.on).toHaveBeenCalledWith('didFinishLaunching', expect.any(Function));
    });
  });

  describe('configureAccessory', () => {
    it('should add accessory to cache and log info', () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const mockAccessory = {
        displayName: 'Test Accessory',
        UUID: 'test-uuid',
        context: { device: { id: 1, name: 'Test' } },
      } as unknown as PlatformAccessory;

      platform.configureAccessory(mockAccessory);

      expect(platform.accessories).toContain(mockAccessory);
      expect(mockedLogger.info).toHaveBeenCalledWith('Loading accessory from cache:', 'Test Accessory');
    });
  });

  describe('discoverDevices', () => {
    it('should call getDevices with enabled types', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      mockCrestronClient.getDevices.mockResolvedValue([]);

      await platform.discoverDevices();

      expect(mockCrestronClient.getDevices).toHaveBeenCalledWith(['Light', 'Shade']);
    });

    it('should warn and truncate when more than 149 devices found', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const manyDevices = Array(150).fill(null).map((_, i) => ({
        id: i,
        name: `Device ${i}`,
        type: 'Light',
        subType: 'Light',
        roomId: 1,
        roomName: 'Room',
        status: false,
        level: 0,
        position: 0,
      }));
      
      mockCrestronClient.getDevices.mockResolvedValue(manyDevices);
      // Mock platformAccessory to return an object with context property
      (mockedAPI.platformAccessory as any).mockImplementation((name: string) => ({
        displayName: name,
        context: {},
      }));

      await platform.discoverDevices();

      expect(mockedLogger.warn).toHaveBeenCalledWith(
        'Found more than 149 devices, Homebridge will crash - truncating to 149 !!!'
      );
    });

    it('should register new accessory when not in cache', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const testDevice: CrestronDevice = {
        id: 1,
        name: 'Test Light',
        type: 'Light',
        subType: 'Light',
        roomId: 1,
        roomName: 'Living Room',
        status: true,
        level: 80,
        position: 0,
      };
      
      mockCrestronClient.getDevices.mockResolvedValue([testDevice]);
      const mockAccessory = { 
        displayName: 'Test Light',
        context: {},
      };
      (mockedAPI.platformAccessory as any).mockReturnValue(mockAccessory);

      await platform.discoverDevices();

      expect(mockedAPI.platformAccessory).toHaveBeenCalledWith('Test Light', 'test-uuid');
      expect(mockedAPI.registerPlatformAccessories).toHaveBeenCalledWith(
        'homebridge-crestron-home',
        'CrestronHomePlatform',
        [mockAccessory]
      );
      expect(platform.accessories).toContain(mockAccessory);
    });

    it('should restore existing accessory from cache', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const testDevice: CrestronDevice = {
        id: 1,
        name: 'Test Light',
        type: 'Light',
        subType: 'Light',
        roomId: 1,
        roomName: 'Living Room',
        status: true,
        level: 80,
        position: 0,
      };
      
      // Add existing accessory to cache
      const existingAccessory = {
        UUID: 'test-uuid',
        displayName: 'Test Light',
        context: { device: { id: 1, name: 'Old Test Light' } },
      } as unknown as PlatformAccessory;
      platform.accessories.push(existingAccessory);
      
      mockCrestronClient.getDevices.mockResolvedValue([testDevice]);

      await platform.discoverDevices();

      expect(mockedLogger.info).toHaveBeenCalledWith('Restoring existing accessory from cache:', 'Test Light');
      expect(existingAccessory.context.device).toEqual(testDevice);
      expect(mockedAPI.updatePlatformAccessories).toHaveBeenCalledWith([existingAccessory]);
      expect(mockedAPI.registerPlatformAccessories).not.toHaveBeenCalled(); // Should not register again
    });
  });

  describe('createCrestronAccessory', () => {
    let platform: CrestronHomePlatform;
    
    beforeEach(() => {
      platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
    });

    it('should handle unsupported accessory type', () => {
      const mockAccessory = {
        displayName: 'Test Unknown',
        context: { device: { type: 'UnknownType' } },
      } as unknown as PlatformAccessory;

      const result = platform.createCrestronAccessory(mockAccessory);

      expect(result).toBe(true);
      expect(mockedLogger.info).toHaveBeenCalledWith('Adding new accessory:', 'Test Unknown');
      expect(mockedLogger.info).toHaveBeenCalledWith('Unsupported accessory type:', 'UnknownType');
    });
  });

  describe('updateDevices', () => {
    it('should call getDevices with enabled types', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      mockCrestronClient.getDevices.mockResolvedValue([]);

      await platform.updateDevices();

      expect(mockCrestronClient.getDevices).toHaveBeenCalledWith(['Light', 'Shade']);
      expect(mockedLogger.info).toHaveBeenCalledWith('Updating Devices state');
    });

    it('should update existing device state', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const testDevice: CrestronDevice = {
        id: 1,
        name: 'Test Light',
        type: 'Light',
        subType: 'Light',
        roomId: 1,
        roomName: 'Living Room',
        status: true,
        level: 80,
        position: 0,
      };

      // Mock device in crestronDevices array
      const mockCrestronAccessory = {
        crestronId: 1,
        updateState: jest.fn(),
      };
      (platform as any).crestronDevices = [mockCrestronAccessory];
      
      mockCrestronClient.getDevices.mockResolvedValue([testDevice]);

      await platform.updateDevices();

      expect(mockCrestronAccessory.updateState).toHaveBeenCalledWith(testDevice);
    });

    it('should restore cached accessory during update when not in crestronDevices', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const testDevice: CrestronDevice = {
        id: 1,
        name: 'Test Light',
        type: 'Light',
        subType: 'Light',
        roomId: 1,
        roomName: 'Living Room',
        status: true,
        level: 80,
        position: 0,
      };

      // Add existing accessory to cache but not to crestronDevices
      const existingAccessory = {
        UUID: 'test-uuid',
        displayName: 'Test Light',
        context: { device: { id: 1, name: 'Old Test Light' } },
      } as unknown as PlatformAccessory;
      platform.accessories.push(existingAccessory);
      
      mockCrestronClient.getDevices.mockResolvedValue([testDevice]);

      await platform.updateDevices();

      expect(mockedLogger.info).toHaveBeenCalledWith('Restoring existing accessory from cache:', 'Test Light');
      expect(existingAccessory.context.device).toEqual(testDevice);
      expect(mockedAPI.updatePlatformAccessories).toHaveBeenCalledWith([existingAccessory]);
    });

    it('should create new device when not found in cache or crestronDevices', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const testDevice: CrestronDevice = {
        id: 1,
        name: 'Test Light',
        type: 'Light',
        subType: 'Light',
        roomId: 1,
        roomName: 'Living Room',
        status: true,
        level: 80,
        position: 0,
      };
      
      mockCrestronClient.getDevices.mockResolvedValue([testDevice]);
      const mockAccessory = { 
        displayName: 'Test Light',
        context: {},
      };
      (mockedAPI.platformAccessory as any).mockReturnValue(mockAccessory);

      await platform.updateDevices();

      expect(mockedLogger.debug).toHaveBeenCalledWith('New device discovered:', 'Test Light');
      expect(mockedAPI.platformAccessory).toHaveBeenCalledWith('Test Light', 'test-uuid');
      expect(mockedAPI.registerPlatformAccessories).toHaveBeenCalledWith(
        'homebridge-crestron-home',
        'CrestronHomePlatform',
        [mockAccessory]
      );
      expect(platform.accessories).toContain(mockAccessory);
    });
  });
});

describe('CrestronHomePlatform reliability', () => {
  let client: { getDevices: jest.Mock; lastFetchOk: boolean };
  const generate = mockedAPI.hap.uuid.generate as jest.Mock;

  const light = (id: number, name = `Light ${id}`): CrestronDevice => ({
    id, name, type: 'Light', subType: 'Light', roomId: 1, roomName: 'Room',
    status: false, level: 0, position: 0,
  });
  const cached = (id: number, name = `Cached ${id}`) =>
    ({ UUID: `uuid-${id}`, displayName: name, context: { device: light(id, name) } }) as unknown as PlatformAccessory;

  beforeEach(() => {
    jest.clearAllMocks();
    client = { getDevices: jest.fn(), lastFetchOk: true };
    MockedCrestronClient.mockImplementation(() => client as unknown as CrestronClient);
    generate.mockImplementation((id: string) => `uuid-${id}`); // distinct UUID per device
    (mockedAPI.platformAccessory as any).mockImplementation((name: string, uuid: string) => ({
      displayName: name, UUID: uuid, context: {},
    }));
  });

  afterEach(() => {
    generate.mockReturnValue('test-uuid'); // restore the shared default for other suites
  });

  describe('stale accessory cleanup', () => {
    it('removes cached accessories the controller no longer returns', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      const keep = cached(1);
      const gone = cached(2, 'Old Scene');
      platform.accessories.push(keep, gone);
      client.getDevices.mockResolvedValue([light(1)]);

      await platform.discoverDevices();

      expect(mockedAPI.unregisterPlatformAccessories).toHaveBeenCalledWith(
        'homebridge-crestron-home', 'CrestronHomePlatform', [gone]);
      expect(platform.accessories).toEqual([keep]);
    });

    it('removes nothing when the fetch failed', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      platform.accessories.push(cached(1), cached(2));
      client.lastFetchOk = false;
      client.getDevices.mockResolvedValue([]);

      await platform.discoverDevices();

      expect(mockedAPI.unregisterPlatformAccessories).not.toHaveBeenCalled();
      expect(platform.accessories).toHaveLength(2);
    });

    it('removes nothing when the controller returns an empty list', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      platform.accessories.push(cached(1));
      client.getDevices.mockResolvedValue([]);

      await platform.discoverDevices();

      expect(mockedAPI.unregisterPlatformAccessories).not.toHaveBeenCalled();
      expect(platform.accessories).toHaveLength(1);
    });

    it('removes nothing when removeStaleAccessories is false', async () => {
      const platform = new CrestronHomePlatform(
        mockedLogger, { ...baseConfig, removeStaleAccessories: false }, mockedAPI);
      platform.accessories.push(cached(1), cached(2));
      client.getDevices.mockResolvedValue([light(1)]);

      await platform.discoverDevices();

      expect(mockedAPI.unregisterPlatformAccessories).not.toHaveBeenCalled();
      expect(platform.accessories).toHaveLength(2);
    });

    it('recovers from a full cache of stale scenes plus one new device (the Dec 2026 crash)', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      // 80 scenes left over from when scenes were enabled, plus 69 current lights = 149, the limit
      for (let id = 1000; id < 1080; id++) {
        platform.accessories.push(cached(id, `Scene ${id}`));
      }
      const lights = Array.from({ length: 69 }, (_, i) => light(i + 1));
      lights.forEach(l => platform.accessories.push(cached(l.id)));
      client.getDevices.mockResolvedValue([...lights, light(500, 'Family Room Tree')]);

      await expect(platform.discoverDevices()).resolves.toBeUndefined();

      expect(platform.accessories).toHaveLength(70);
      expect(mockedAPI.registerPlatformAccessories).toHaveBeenCalledTimes(1);
      expect(platform.accessories.map(a => a.displayName)).toContain('Family Room Tree');
    });
  });

  describe('bridge accessory limit', () => {
    it('logs instead of registering when the bridge already has 149 accessories', () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      for (let id = 1; id <= 149; id++) {
        platform.accessories.push(cached(id));
      }
      const extra = { displayName: 'One Too Many', UUID: 'uuid-999', context: { device: light(999) } };

      expect(() => platform.registerNewAccessory(extra as unknown as PlatformAccessory)).not.toThrow();

      expect(mockedAPI.registerPlatformAccessories).not.toHaveBeenCalled();
      expect(platform.accessories).toHaveLength(149);
      expect(mockedLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Bridge is full'), 'One Too Many', expect.any(String));
    });
  });

  describe('updateDevices', () => {
    it('skips a run while the previous one is still in progress', async () => {
      const platform = new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
      let finishFirst: (devices: CrestronDevice[]) => void = () => undefined;
      client.getDevices.mockReturnValueOnce(new Promise(resolve => {
        finishFirst = resolve;
      }));

      const first = platform.updateDevices();
      await platform.updateDevices(); // should return straight away
      expect(client.getDevices).toHaveBeenCalledTimes(1);

      finishFirst([]);
      await first;
      client.getDevices.mockResolvedValue([]);
      await platform.updateDevices(); // runs again once the first has finished
      expect(client.getDevices).toHaveBeenCalledTimes(2);
    });
  });

  describe('startup', () => {
    it('logs discovery errors instead of letting them end the child bridge', async () => {
      jest.useFakeTimers(); // keeps the update interval from running after the test
      try {
        new CrestronHomePlatform(mockedLogger, baseConfig, mockedAPI);
        const onLaunch = (mockedAPI.on as jest.Mock).mock.calls.find(c => c[0] === 'didFinishLaunching')[1];
        client.getDevices.mockRejectedValue(new Error('boom'));

        onLaunch();
        await Promise.resolve(); // let the rejected discovery settle
        await Promise.resolve();

        expect(mockedLogger.error).toHaveBeenCalledWith(
          'Device discovery failed, will retry on next update:', expect.any(Error));
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });
  });
});
