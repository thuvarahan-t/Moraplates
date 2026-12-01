import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

// The logo plate as the pin, so we don't depend on Leaflet's default marker images.
const pin = (big = false) => L.divIcon({
  className: 'mpin' + (big ? ' big' : ''),
  html: '<svg viewBox="0 0 200 200" aria-hidden="true"><use href="#mark"/></svg>',
  iconSize: big ? [44, 44] : [34, 34],
  iconAnchor: big ? [22, 22] : [17, 17],
})

/**
 * OpenStreetMap via Leaflet.
 *  - points + onOpen: show canteen pins; tapping one calls onOpen(id).
 *  - value + onPick: picker mode; tap the map (or drag the pin) to choose a spot.
 */
export default function LeafletMap({ campus, points, onOpen, value, onPick, height, zoom }) {
  const box = useRef(null)
  const map = useRef(null)
  const layer = useRef(null)
  const picker = useRef(null)
  const cb = useRef({ onOpen, onPick })
  cb.current = { onOpen, onPick }

  useEffect(() => {
    const start = value ? [value.lat, value.lng] : points.length ? [points[0].lat, points[0].lng] : campus
    const m = L.map(box.current, { scrollWheelZoom: false, zoomControl: true }).setView(start, zoom)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      detectRetina: true,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m)
    layer.current = L.layerGroup().addTo(m)
    m.on('click', e => cb.current.onPick?.({ lat: e.latlng.lat, lng: e.latlng.lng }))
    map.current = m
    const invalidate = () => m.invalidateSize({ pan: false })
    requestAnimationFrame(invalidate)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', invalidate)
    viewport?.addEventListener('scroll', invalidate)
    window.addEventListener('resize', invalidate)
    const dialog = box.current?.closest('dialog')
    dialog?.addEventListener('toggle', invalidate)
    return () => {
      viewport?.removeEventListener('resize', invalidate)
      viewport?.removeEventListener('scroll', invalidate)
      window.removeEventListener('resize', invalidate)
      dialog?.removeEventListener('toggle', invalidate)
      m.remove()
      map.current = null
      picker.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Canteen pins
  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    points.forEach(p => {
      const tooltip=document.createElement('span'); tooltip.textContent=p.label
      L.marker([p.lat, p.lng], { icon: pin(), title: p.label, keyboard: true })
        .bindTooltip(tooltip, { direction: 'top', offset: [0, -16] })
        .on('click', () => cb.current.onOpen?.(p.id))
        .addTo(g)
    })
    if (points.length > 1 && !value) map.current.fitBounds(points.map(p => [p.lat, p.lng]), { padding: [40, 40], maxZoom: 18 })
  }, [points, value])

  // Picker pin
  useEffect(() => {
    const m = map.current
    if (!m || !onPick) return
    if (!value) { picker.current?.remove(); picker.current = null; return }
    if (!picker.current) {
      picker.current = L.marker([value.lat, value.lng], { icon: pin(true), draggable: true })
        .on('dragend', e => { const ll = e.target.getLatLng(); cb.current.onPick?.({ lat: ll.lat, lng: ll.lng }) })
        .addTo(m)
    } else {
      picker.current.setLatLng([value.lat, value.lng])
    }
    if(!m.getBounds().contains([value.lat,value.lng]))m.panTo([value.lat,value.lng])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng])

  return <div className="map" ref={box} style={{ height }} />
}
