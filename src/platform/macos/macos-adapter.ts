import { readLsof } from '../command';
import { PosixAdapter } from '../posix/process-group';

export class MacOSAdapter extends PosixAdapter {
  protected listeners(signal: AbortSignal) {
    return readLsof('/usr/sbin/lsof', signal);
  }
}
