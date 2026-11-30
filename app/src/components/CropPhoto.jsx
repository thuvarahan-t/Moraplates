import { lazy } from 'react'
import { Pencil } from 'lucide-react'
import { ChunkBoundary, loadChunk } from '../lib/lazyChunk'
import '../styles/photo-picker.css'

const PhotoEditor = lazy(() => loadChunk(() => import('./PhotoEditor')))

export default function CropPhoto(props) {
  return (
    <ChunkBoundary fallback={<p role="status">Loading photo editor…</p>} onCancel={props.onCancel}>
      <PhotoEditor {...props} />
    </ChunkBoundary>
  )
}

/** The ✏️ on a picked photo that opens the editor. `label` adds text beside the icon on wide tiles. */
export function EditPhotoButton({ onClick, disabled, label }) {
  return (
    <button type="button" className={'photo-edit' + (label ? ' wide' : '')} onClick={onClick} disabled={disabled}
      aria-label="Edit photo" title="Edit photo: crop, filters, adjust">
      <Pencil size={label ? 15 : 16} strokeWidth={2.4} aria-hidden="true" />{label && <span>{label}</span>}
    </button>
  )
}
