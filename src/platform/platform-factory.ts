import type { PlatformAdapter } from '../core';
import { LinuxAdapter } from './linux/linux-adapter';
import { MacOSAdapter } from './macos/macos-adapter';
import { WindowsAdapter } from './windows/windows-adapter';

export function createPlatformAdapter(platform = process.platform): PlatformAdapter {
  switch (platform) {
    case 'darwin':
      return new MacOSAdapter();
    case 'linux':
      return new LinuxAdapter();
    case 'win32':
      return new WindowsAdapter();
    default:
      throw new Error('Unsupported platform: ' + platform);
  }
}
