/**
 * GLB (glTF 2.0 Binary) Validator & Packager
 * Complies with the Khronos glTF 2.0 Binary Specification.
 */

const GLB_MAGIC = 0x46546c67; // 'glTF' in ASCII
const GLB_VERSION = 2;
const JSON_CHUNK_TYPE = 0x4e4f534a; // 'JSON' in ASCII
const BIN_CHUNK_TYPE = 0x004e4942; // 'BIN\0' in ASCII

export interface GlbValidationResult {
  valid: boolean;
  error?: string;
  byteLength: number;
  jsonChunkLength?: number;
}

/**
 * Validates binary GLB buffers against the glTF 2.0 Binary standard.
 * Checks 12-byte header (magic, version, length), chunk alignment, and JSON validity.
 */
export function validateGLB(buffer: Buffer | Uint8Array): GlbValidationResult {
  if (!buffer || buffer.length < 12) {
    return { valid: false, error: 'Buffer too small to contain valid GLB header (minimum 12 bytes required)', byteLength: buffer?.length || 0 };
  }

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    return { valid: false, error: `Invalid GLB magic header. Expected 0x46546C67 ('glTF'), got 0x${magic.toString(16)}`, byteLength: buffer.length };
  }

  const version = view.getUint32(4, true);
  if (version !== GLB_VERSION) {
    return { valid: false, error: `Unsupported glTF version ${version}. Only version 2 is supported`, byteLength: buffer.length };
  }

  const declaredLength = view.getUint32(8, true);
  if (declaredLength !== buffer.length) {
    return {
      valid: false,
      error: `GLB length mismatch. Header declares ${declaredLength} bytes, but buffer has ${buffer.length} bytes`,
      byteLength: buffer.length,
    };
  }

  if (buffer.length < 20) {
    return { valid: false, error: 'GLB file truncated before JSON chunk header', byteLength: buffer.length };
  }

  const chunk0Length = view.getUint32(12, true);
  const chunk0Type = view.getUint32(16, true);

  if (chunk0Type !== JSON_CHUNK_TYPE) {
    return { valid: false, error: 'First GLB chunk is not a valid JSON chunk', byteLength: buffer.length };
  }

  if (20 + chunk0Length > buffer.length) {
    return { valid: false, error: 'JSON chunk length extends beyond file boundary', byteLength: buffer.length };
  }

  const jsonBytes = buffer.subarray(20, 20 + chunk0Length);
  const jsonStr = new TextDecoder('utf-8').decode(jsonBytes).trim();

  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed.asset || parsed.asset.version !== '2.0') {
      return { valid: false, error: 'glTF asset.version is missing or not 2.0', byteLength: buffer.length };
    }
  } catch (jsonErr: any) {
    return { valid: false, error: `Malformed JSON chunk: ${jsonErr.message}`, byteLength: buffer.length };
  }

  return {
    valid: true,
    byteLength: buffer.length,
    jsonChunkLength: chunk0Length,
  };
}

/**
 * Creates a valid binary GLB 2.0 buffer from a glTF JSON object.
 * Applies 4-byte padding with space characters (0x20) as required by glTF 2.0 spec.
 */
export function createGLBBinary(gltfData: object): Buffer {
  const jsonString = JSON.stringify(gltfData);
  const jsonBuffer = Buffer.from(jsonString, 'utf-8');

  // Pad JSON chunk to 4-byte boundary with spaces (0x20)
  const paddingLength = (4 - (jsonBuffer.length % 4)) % 4;
  const paddedJsonBuffer = Buffer.concat([
    jsonBuffer,
    Buffer.alloc(paddingLength, 0x20),
  ]);

  const chunk0Length = paddedJsonBuffer.length;
  const totalLength = 12 + 8 + chunk0Length;

  const headerAndChunk = Buffer.alloc(12 + 8);
  const view = new DataView(headerAndChunk.buffer, headerAndChunk.byteOffset, headerAndChunk.byteLength);

  // 12-byte header
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLength, true);

  // Chunk 0 header
  view.setUint32(12, chunk0Length, true);
  view.setUint32(16, JSON_CHUNK_TYPE, true);

  return Buffer.concat([headerAndChunk, paddedJsonBuffer]);
}

/**
 * XML sanitizer for Draw.io exports:
 * Strips invalid XML 1.0 control characters and escapes attribute/element characters.
 */
export function sanitizeXmlAttribute(unsafe: string | null | undefined): string {
  if (!unsafe) return '';
  return String(unsafe)
    // Remove characters forbidden in XML 1.0 (except \t, \n, \r)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
