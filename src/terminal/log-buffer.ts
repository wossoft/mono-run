// Count UTF-16 storage conservatively, including the unfinished line. The
// number of array slots is separately bounded by the configured line count.
export class LogBuffer {
  private readonly lines: string[] = [];
  private head = 0;
  private count = 0;
  private units = 0;
  private partial = false;
  private readonly capacity: number;
  private readonly maxUnits: number;

  constructor(maxBufferLines = 2000, maxBytes = 4 * 1024 * 1024) {
    this.capacity = Math.max(1, Math.floor(maxBufferLines));
    this.maxUnits = Math.max(1, Math.floor(maxBytes / 2));
  }

  get hasLogs(): boolean {
    return this.count > 0;
  }

  append(text: string): void {
    let start = 0;
    while (start < text.length) {
      const end = text.indexOf('\n', start);
      let line = text.slice(start, end < 0 ? undefined : end);
      if (this.partial) {
        const last = (this.head + --this.count) % this.capacity;
        const prefix = this.lines[last]!;
        this.units -= prefix.length;
        line = prefix + line;
      }
      if (end >= 0 && line.endsWith('\r')) line = line.slice(0, -1);
      if (line.length > this.maxUnits || (text.length > 4096 && line.length < text.length / 2)) {
        // A slice can keep its entire parent chunk alive in V8.
        line = Buffer.from(line.slice(-this.maxUnits), 'utf16le').toString('utf16le');
      }
      while (
        this.count &&
        (this.count === this.capacity || this.units + line.length > this.maxUnits)
      ) {
        this.units -= this.lines[this.head]!.length;
        this.lines[this.head] = '';
        this.head = (this.head + 1) % this.capacity;
        this.count--;
      }
      this.lines[(this.head + this.count++) % this.capacity] = line;
      this.units += line.length;
      this.partial = end < 0;
      if (this.partial) break;
      start = end + 1;
    }
  }

  appendLine(line: string): void {
    this.append(line + '\n');
  }

  recent(maxLines = this.capacity): string[] {
    const size = Math.min(this.count, Math.max(0, Math.floor(maxLines)));
    return Array.from(
      { length: size },
      (_, i) => this.lines[(this.head + this.count - size + i) % this.capacity]!,
    );
  }

  replay(): string {
    return this.recent().join('\n') + (this.count && !this.partial ? '\n' : '');
  }

  clear(): void {
    this.lines.length = this.head = this.count = this.units = 0;
    this.partial = false;
  }
}
