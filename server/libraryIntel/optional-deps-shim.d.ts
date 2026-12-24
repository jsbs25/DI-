declare module '@huggingface/transformers' {
  export function pipeline(...args: any[]): Promise<any>;
  export const env: Record<string, any>;
}

declare module 'sqlite-vec' {
  export function load(db: any): void;
  export function getLoadablePath(): string;
}

declare module 'tesseract.js' {
  export function createWorker(...args: any[]): Promise<any>;
}

declare module '@capacitor/cli' {
  export type CapacitorConfig = Record<string, any>;
}

declare module 'playwright-core' {
  export interface BrowserPage {
    on(event: string, listener: (arg: any) => void): void;
    evaluate<T = any>(fn: (arg: any) => T, arg?: any): Promise<T>;
    [key: string]: any;
  }
  export interface BrowserContext {
    newPage(): Promise<BrowserPage>;
    [key: string]: any;
  }
  export interface Browser {
    newContext(options?: any): Promise<BrowserContext>;
    newPage(options?: any): Promise<BrowserPage>;
    close(): Promise<void>;
    [key: string]: any;
  }
  export const chromium: {
    launch(options?: any): Promise<Browser>;
    [key: string]: any;
  };
}

