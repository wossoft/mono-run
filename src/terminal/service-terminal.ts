import * as vscode from 'vscode';

export class ServiceTerminal implements vscode.Pseudoterminal {
  private readonly writer = new vscode.EventEmitter<string>();
  private readonly closer = new vscode.EventEmitter<number | void>();
  readonly onDidWrite = this.writer.event;
  readonly onDidClose = this.closer.event;
  private opened = false;
  private closed = false;
  private closeRequested = false;
  private previousCR = false;

  constructor(
    private readonly replay: () => string,
    private readonly interrupt: () => void,
    private readonly canCloseOnEnter: () => boolean,
    private readonly onClosed: () => void,
  ) {}

  open(): void {
    if (this.closed) return;
    this.opened = true;
    this.write(this.replay());
  }

  write(text: string): void {
    if (!this.opened || !text) return;
    const previousCR = this.previousCR;
    this.previousCR = text.endsWith('\r');
    this.writer.fire(
      text.replace(/\n/g, (_, index: number) =>
        (index ? text[index - 1] === '\r' : previousCR) ? '\n' : '\r\n',
      ),
    );
  }

  handleInput(data: string): void {
    if (this.closed) return;
    if (data.includes('\x03')) {
      this.interrupt();
      return;
    }
    if (
      !this.closeRequested &&
      this.canCloseOnEnter() &&
      (data.includes('\r') || data.includes('\n'))
    ) {
      this.closeRequested = true;
      this.closer.fire();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.opened = false;
    this.writer.dispose();
    this.closer.dispose();
    this.onClosed();
  }
}
