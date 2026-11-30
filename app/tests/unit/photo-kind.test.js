import test from 'node:test'
import assert from 'node:assert/strict'
import { photoKind } from '../../src/lib/crop.js'

const bytes = (...parts) => {
  const out = []
  for (const p of parts) out.push(...(typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p))
  while (out.length < 32) out.push(0)
  return new Uint8Array(out)
}
const ftyp = (major, ...compatible) => bytes([0, 0, 0, 0x20], 'ftyp', major, [0, 0, 0, 0], ...compatible)

test('photos are recognised by their bytes even when the picker gives no MIME type', () => {
  assert.equal(photoKind(bytes([0xff, 0xd8, 0xff, 0xe1])), 'image')
  assert.equal(photoKind(bytes([0x89], 'PNG\r\n')), 'image')
  assert.equal(photoKind(bytes('RIFF', [1, 2, 3, 4], 'WEBP')), 'image')
  assert.equal(photoKind(bytes('GIF89a')), 'image')
})

test('Samsung/iPhone HEIF is sent to the converter, AVIF to the browser', () => {
  assert.equal(photoKind(ftyp('heic', 'mif1', 'heic')), 'heif')
  assert.equal(photoKind(ftyp('mif1', 'mif1', 'heic')), 'heif')
  assert.equal(photoKind(ftyp('avif', 'mif1', 'avif')), 'image')
  assert.equal(photoKind(ftyp('mif1', 'mif1', 'avif')), 'image')
})

test('unknown bytes fall back to the name or type, and non-photos are refused', () => {
  const blank = new Uint8Array(32)
  assert.equal(photoKind(blank, 'IMG_2041.HEIC', ''), 'heif')
  assert.equal(photoKind(blank, 'x', 'image/heif'), 'heif')
  assert.equal(photoKind(blank, '20261130_101500.jpg', 'application/octet-stream'), 'image')
  assert.equal(photoKind(blank, 'menu.svg', 'image/svg+xml'), 'image')
  assert.equal(photoKind(blank, 'notes.pdf', 'application/pdf'), null)
  assert.equal(photoKind(bytes('%PDF-1.7'), 'scan', ''), null)
})
