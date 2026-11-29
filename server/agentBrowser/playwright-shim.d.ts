/**
 * Playwright 最小类型垫片（One Browser 真浏览器层用）。
 * 生产服务器装好 playwright 后以官方类型为准（skipLibCheck 容忍差异）；
 * 本垫片保证未装包的环境里 tsc 仍能通过，运行时动态 import 失败即诚实降级。
 */
declare module 'playwright' {
  export interface PwAccessibilityNode {
    role?: string;
    name?: string;
    value?: string;
    children?: PwAccessibilityNode[];
    [key: string]: unknown;
  }
  export interface PwDownload {
    suggestedFilename(): string;
    saveAs(path: string): Promise<void>;
  }
  export interface PwPage {
    goto(url: string, opts?: Record<string, unknown>): Promise<unknown>;
    click(selector: string, opts?: Record<string, unknown>): Promise<void>;
    fill(selector: string, value: string, opts?: Record<string, unknown>): Promise<void>;
    press(selector: string, key: string, opts?: Record<string, unknown>): Promise<void>;
    type(selector: string, text: string, opts?: Record<string, unknown>): Promise<void>;
    setInputFiles(selector: string, files: string | string[]): Promise<void>;
    evaluate<T>(fn: string | ((arg: never) => T)): Promise<T>;
    screenshot(opts?: Record<string, unknown>): Promise<Buffer>;
    title(): Promise<string>;
    url(): string;
    waitForEvent(event: 'download', opts?: Record<string, unknown>): Promise<PwDownload>;
    waitForLoadState(state?: string, opts?: Record<string, unknown>): Promise<void>;
    waitForSelector(selector: string, opts?: Record<string, unknown>): Promise<unknown>;
    waitForTimeout(timeout: number): Promise<void>;
    textContent(selector: string, opts?: Record<string, unknown>): Promise<string | null>;
    setDefaultTimeout(timeout: number): void;
    accessibility: { snapshot(opts?: Record<string, unknown>): Promise<PwAccessibilityNode | null> };
    mouse: {
      click(x: number, y: number, opts?: Record<string, unknown>): Promise<void>;
      wheel(deltaX: number, deltaY: number): Promise<void>;
      move(x: number, y: number): Promise<void>;
    };
    keyboard: {
      press(key: string): Promise<void>;
      type(text: string): Promise<void>;
    };
    close(): Promise<void>;
  }
  export interface PwBrowserContext {
    newPage(): Promise<PwPage>;
    storageState(opts?: { path?: string }): Promise<unknown>;
    close(): Promise<void>;
  }
  export interface PwBrowser {
    newContext(opts?: Record<string, unknown>): Promise<PwBrowserContext>;
    close(): Promise<void>;
  }
  export const chromium: {
    launch(opts?: Record<string, unknown>): Promise<PwBrowser>;
    executablePath(): string;
  };
}
