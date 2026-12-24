declare module 'picomatch' {
  export default function picomatch(
    pattern: string,
    options: { dot: boolean; nonegate: boolean },
  ): (input: string) => boolean;
}
