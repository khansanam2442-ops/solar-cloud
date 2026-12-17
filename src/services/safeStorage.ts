/**
 * Strict In-Memory Cache Wrapper for Solar Urja ERP
 *
 * All persistent state lives on the production MySQL backend with HttpOnly session cookies.
 * Zero browser localStorage, sessionStorage, IndexedDB, or window.name persistence is used.
 */

class InMemoryStorageWrapper {
  private memoryStore: Map<string, string> = new Map();

  public getItem(key: string): string | null {
    const val = this.memoryStore.get(key);
    return val !== undefined && val !== '' ? val : null;
  }

  public setItem(key: string, value: string): void {
    this.memoryStore.set(key, String(value));
  }

  public removeItem(key: string): void {
    this.memoryStore.delete(key);
  }

  public clear(): void {
    this.memoryStore.clear();
  }

  public hasItem(key: string): boolean {
    return this.getItem(key) !== null;
  }
}

export const safeStorage = new InMemoryStorageWrapper();
export const safeSessionStorage = new InMemoryStorageWrapper();
