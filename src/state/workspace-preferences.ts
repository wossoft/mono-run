import * as vscode from 'vscode';
import type { ServiceId } from '../core';

const STORAGE_KEY = 'monorun.workspacePreferences.v1';

interface StoredPreferences {
  pinnedIds: ServiceId[];
  hiddenIds: ServiceId[];
  showHidden: boolean;
  groupByLanguage: boolean;
}

export class WorkspacePreferences implements vscode.Disposable {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  private readonly pinnedIds: Set<ServiceId>;
  private readonly hiddenIds: Set<ServiceId>;
  private showHidden: boolean;
  private groupByLanguage: boolean;

  constructor(private readonly state: vscode.Memento) {
    const saved = state.get<Partial<StoredPreferences>>(STORAGE_KEY);
    this.pinnedIds = new Set(Array.isArray(saved?.pinnedIds) ? saved.pinnedIds : []);
    this.hiddenIds = new Set(Array.isArray(saved?.hiddenIds) ? saved.hiddenIds : []);
    this.showHidden = Boolean(saved?.showHidden);
    this.groupByLanguage =
      typeof saved?.groupByLanguage === 'boolean' ? saved.groupByLanguage : true;
  }

  isPinned(serviceId: ServiceId): boolean {
    return this.pinnedIds.has(serviceId);
  }

  isHidden(serviceId: ServiceId): boolean {
    return this.hiddenIds.has(serviceId);
  }

  isShowingHidden(): boolean {
    return this.showHidden;
  }

  isGroupedByLanguage(): boolean {
    return this.groupByLanguage;
  }

  async setGroupByLanguage(grouped: boolean): Promise<void> {
    if (this.groupByLanguage === grouped) {
      return;
    }
    this.groupByLanguage = grouped;
    await this.persist();
  }

  hasHiddenServices(knownServiceIds?: ReadonlySet<ServiceId>): boolean {
    if (!knownServiceIds) {
      return this.hiddenIds.size > 0;
    }
    for (const id of this.hiddenIds) {
      if (knownServiceIds.has(id)) {
        return true;
      }
    }
    return false;
  }

  getHiddenIds(): readonly ServiceId[] {
    return [...this.hiddenIds];
  }

  async setPinned(serviceId: ServiceId, pinned: boolean): Promise<void> {
    const changed = pinned ? !this.pinnedIds.has(serviceId) : this.pinnedIds.has(serviceId);
    if (!changed) {
      return;
    }
    if (pinned) {
      this.pinnedIds.add(serviceId);
    } else {
      this.pinnedIds.delete(serviceId);
    }
    await this.persist();
  }

  async setHidden(serviceId: ServiceId, hidden: boolean): Promise<void> {
    const changed = hidden ? !this.hiddenIds.has(serviceId) : this.hiddenIds.has(serviceId);
    if (!changed) {
      return;
    }
    if (hidden) {
      this.hiddenIds.add(serviceId);
    } else {
      this.hiddenIds.delete(serviceId);
    }
    await this.persist();
  }

  async toggleShowHidden(): Promise<boolean> {
    this.showHidden = !this.showHidden;
    await this.persist();
    return this.showHidden;
  }

  async restoreAllHidden(): Promise<number> {
    const count = this.hiddenIds.size;
    if (count === 0 && !this.showHidden) {
      return 0;
    }
    this.hiddenIds.clear();
    this.showHidden = false;
    await this.persist();
    return count;
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }

  private async persist(): Promise<void> {
    const payload: StoredPreferences = {
      pinnedIds: [...this.pinnedIds],
      hiddenIds: [...this.hiddenIds],
      showHidden: this.showHidden,
      groupByLanguage: this.groupByLanguage,
    };
    await this.state.update(STORAGE_KEY, payload);
    this.onDidChangeEmitter.fire();
  }
}
