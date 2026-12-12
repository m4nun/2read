/// <reference types="vite/client" />

declare module '@foliate/view.js' {
  export function makeBook(file: File | Blob | string): Promise<any>;
  export class View extends HTMLElement {
    book: any;
    renderer: any;
    lastLocation: any;
    isFixedLayout: boolean;
    open(book: File | Blob | string): Promise<void>;
    init(opts: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
    close(): void;
    goTo(target: any, opts?: { focus?: boolean }): Promise<any>;
    goToFraction(frac: number): Promise<void>;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
    goLeft(): Promise<void>;
    goRight(): Promise<void>;
    deselect(): void;
  }
}
