declare module "pptx-browser" {
  export class PptxRenderer {
    readonly slideCount: number;
    load(
      source: ArrayBuffer | Uint8Array | Blob | File,
      onProgress?: (progress: number, message: string) => void
    ): Promise<void>;
    renderSlide(index: number, canvas: HTMLCanvasElement, width?: number): Promise<void>;
    destroy(): void;
  }
}
