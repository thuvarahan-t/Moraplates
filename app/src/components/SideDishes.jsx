import { useEffect, useRef } from 'react'
import { Plus, X } from 'lucide-react'

const MAX_SIDE_DISHES = 3

export default function SideDishes({ dishes, onChange, disabled }) {
  const focusNew = useRef(false)
  const lastInput = useRef(null)

  useEffect(() => {
    if (!focusNew.current) return
    focusNew.current = false
    lastInput.current?.focus()
  }, [dishes.length])

  function addDish() {
    focusNew.current = true
    onChange([...dishes, ''])
  }

  return <div className="pf-sides">
    {dishes.map((dish, index) => (
      <div className="pf-side-row" key={index}>
        <label className="fl">
          <span>Side dish {index + 1}</span>
          <input ref={index === dishes.length - 1 ? lastInput : null} value={dish} maxLength={40}
            placeholder="Boiled egg" disabled={disabled}
            onChange={event => onChange(dishes.map((name, i) => i === index ? event.target.value : name))} />
        </label>
        <button type="button" className="social-icon" aria-label={`Remove side dish ${index + 1}`}
          disabled={disabled} onClick={() => onChange(dishes.filter((_, i) => i !== index))}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    ))}
    {dishes.length < MAX_SIDE_DISHES && (
      <button type="button" className="mini" disabled={disabled} onClick={addDish}>
        <Plus size={16} aria-hidden="true" /> Add side dish
      </button>
    )}
  </div>
}
