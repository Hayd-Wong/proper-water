/** The parts of libheif-js's ES-module build (libheif compiled to WebAssembly) that Proper Water uses. */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  export interface HeifImage {
    get_width(): number
    get_height(): number
    is_primary(): boolean
    /** Decode to interleaved RGBA, with the image's rotation and mirroring applied. Calls back with null on failure. */
    display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (result: unknown) => void): void
    free(): void
  }
  export interface HeifDecoder {
    /** The file's top-level images, or an empty list when it can't be read. Frees the previous file's data. */
    decode(bytes: Uint8Array): HeifImage[]
  }
  export interface LibHeif {
    HeifDecoder: new () => HeifDecoder
  }
  /** Instantiates the module. The WebAssembly is compiled synchronously, so call it in a worker. */
  export default function libheif(options?: Record<string, unknown>): LibHeif
}
