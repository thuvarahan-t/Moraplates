import { useState } from 'react'
import { askConfirm } from '../components/ConfirmDialog'
import { moderateContent } from '../data/admin'
import { deleteCanteenPhoto, friendly } from '../data/queries'
import { CANTEEN_READS, CANTEEN_REMOVAL_READS, FOOD_READS, GALLERY_READS, PLATE_READS } from '../data/readKeys'
import { useAuth, useModeration } from './auth'
import { useFx } from './fx'
import { usePost } from './post'

export function useCanteenRemoval() {
  const { allowed } = useModeration()
  const { session } = useAuth()
  const { toast } = useFx()
  const { invalidate } = usePost()
  const [busy, setBusy] = useState(false)

  async function perform(action, resources, confirmation, success, notify = toast) {
    if (busy || !(await askConfirm(confirmation, { confirmLabel: 'Delete' }))) return false
    setBusy(true)
    try {
      const { storageRemoved } = await action()
      invalidate(...resources)
      notify(storageRemoved ? success : `${success}. Photo storage cleanup needs attention.`)
      return true
    } catch (error) {
      notify(friendly(error))
      return false
    } finally {
      setBusy(false)
    }
  }

  function remove(kind, id, { confirmation, success, photoPath, notify }) {
    if (!allowed) return false
    const resources = {
      canteens: CANTEEN_REMOVAL_READS,
      foods: [...FOOD_READS, ...PLATE_READS],
      food_photos: ['catalog', 'canteen', 'food-details'],
      canteen_status_reports: CANTEEN_READS,
      canteen_photos: GALLERY_READS,
      canteen_covers: GALLERY_READS,
    }[kind] ?? []
    return perform(() => moderateContent(kind, id, photoPath), resources, confirmation, success, notify)
  }

  function canRemovePhoto(photo) {
    const userId = session?.user?.id
    return allowed || (!!userId && photo.userId === userId)
  }

  function removePhoto(photo, { confirmation = 'Delete this canteen photo?', notify } = {}) {
    if (!canRemovePhoto(photo)) return false
    if (allowed) return remove('canteen_photos', photo.id, { confirmation, success: 'Photo deleted', photoPath: photo.path, notify })
    return perform(async () => ({ storageRemoved: await deleteCanteenPhoto(photo) }), GALLERY_READS, confirmation, 'Photo deleted', notify)
  }

  function removeCover(canteen, notify) {
    return remove('canteen_covers', canteen.id, {
      confirmation: `Delete the cover photo for ${canteen.name}?`,
      success: 'Canteen cover photo deleted',
      photoPath: canteen.photoPath,
      notify,
    })
  }

  return { allowed, busy, canRemovePhoto, remove, removeCover, removePhoto }
}
