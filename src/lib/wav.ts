interface ParsedWav {
  header: Uint8Array<ArrayBuffer>;
  data: Uint8Array<ArrayBuffer>;
}

async function parseWav(blob: Blob): Promise<ParsedWav | null> {
  const buffer = await blob.arrayBuffer();
  const view = new DataView(buffer);
  let offset = 12; // past "RIFF" + size + "WAVE"
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(
      ...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)),
    );
    const size = view.getUint32(offset + 4, true);
    if (id === "data") {
      const start = offset + 8;
      return {
        header: new Uint8Array(buffer.slice(0, offset)),
        data: new Uint8Array(
          buffer.slice(start, Math.min(start + size, buffer.byteLength)),
        ),
      };
    }
    offset += 8 + size + (size & 1);
  }
  return null;
}

/** Joins WAVs that share one format (as the VAD encoder produces) into a single WAV. */
export async function mergeWavBlobs(blobs: Blob[]): Promise<Blob | null> {
  const parsed = (await Promise.all(blobs.map(parseWav))).filter(
    (wav): wav is ParsedWav => wav !== null,
  );
  if (parsed.length === 0) return null;

  const dataLength = parsed.reduce((sum, wav) => sum + wav.data.length, 0);
  const header = parsed[0]!.header;
  new DataView(header.buffer).setUint32(4, header.length + dataLength, true);

  const dataChunkHeader = new Uint8Array(8);
  dataChunkHeader.set([0x64, 0x61, 0x74, 0x61]); // "data"
  new DataView(dataChunkHeader.buffer).setUint32(4, dataLength, true);

  return new Blob([header, dataChunkHeader, ...parsed.map((wav) => wav.data)], {
    type: "audio/wav",
  });
}

/** Halves a float32 WAV (the VAD encoder's output) for storage; any other format is returned unchanged. */
export async function toPcm16Wav(blob: Blob): Promise<Blob> {
  try {
    const parsed = await parseWav(blob);
    if (!parsed) return blob;
    const fmt = new DataView(parsed.header.buffer);
    const isFloat32 =
      fmt.getUint16(20, true) === 3 && fmt.getUint16(34, true) === 32;
    if (!isFloat32) return blob;

    const channels = fmt.getUint16(22, true);
    const sampleRate = fmt.getUint32(24, true);
    const samples = new Float32Array(
      parsed.data.buffer,
      0,
      parsed.data.byteLength >> 2,
    );
    const dataLength = samples.length * 2;
    const out = new DataView(new ArrayBuffer(44 + dataLength));
    const writeTag = (offset: number, tag: string) =>
      [...tag].forEach((c, i) => out.setUint8(offset + i, c.charCodeAt(0)));

    writeTag(0, "RIFF");
    out.setUint32(4, 36 + dataLength, true);
    writeTag(8, "WAVE");
    writeTag(12, "fmt ");
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true); // PCM
    out.setUint16(22, channels, true);
    out.setUint32(24, sampleRate, true);
    out.setUint32(28, sampleRate * channels * 2, true);
    out.setUint16(32, channels * 2, true);
    out.setUint16(34, 16, true);
    writeTag(36, "data");
    out.setUint32(40, dataLength, true);
    samples.forEach((sample, i) => {
      const clamped = Math.max(-1, Math.min(1, sample));
      out.setInt16(44 + i * 2, Math.round(clamped * 0x7fff), true);
    });
    return new Blob([out], { type: "audio/wav" });
  } catch {
    return blob;
  }
}
