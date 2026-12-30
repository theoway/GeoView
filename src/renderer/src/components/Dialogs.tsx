import { useVirtualizer } from '@tanstack/react-virtual'
import { type ReactNode, useEffect, useRef } from 'react'
import type { SkippedRow } from '../../../shared/types'
import { formatNumber } from '../scale'
import { deleteMap, useStore } from '../store'

const close = () => useStore.setState({ dialog: null })

export function Dialogs() {
  const dialog = useStore((s) => s.dialog)
  const name = useStore((s) => s.draft?.name)
  if (!dialog) return null
  switch (dialog.type) {
    case 'unsaved':
      return (
        <Modal key="unsaved" title={`Save changes to “${name}”?`} onCancel={() => dialog.resolve('cancel')}>
          <p>Changes you don’t save will be lost.</p>
          <div className="actions">
            <button onClick={() => dialog.resolve('cancel')}>Cancel</button>
            <button onClick={() => dialog.resolve('discard')}>Discard</button>
            <button className="primary" autoFocus onClick={() => dialog.resolve('save')}>
              Save
            </button>
          </div>
        </Modal>
      )
    case 'delete':
      return (
        <Modal key="delete" title={`Delete “${dialog.map.name}”?`} onCancel={close}>
          <p>The saved map is removed for good. Your Excel file and other maps are not affected.</p>
          <div className="actions">
            <button autoFocus onClick={close}>
              Cancel
            </button>
            <button className="primary danger" onClick={() => void deleteMap(dialog.map.id)}>
              Delete
            </button>
          </div>
        </Modal>
      )
    case 'error':
      return (
        <Modal key="error" title={dialog.title} onCancel={close}>
          <p className="message">{dialog.message}</p>
          <div className="actions">
            <button className="primary" autoFocus onClick={close}>
              OK
            </button>
          </div>
        </Modal>
      )
    case 'summary':
      return (
        <Modal key="summary" title={`Import summary: ${dialog.meta.fileName}`} onCancel={close}>
          <p>
            <strong>{formatNumber(dialog.meta.rowCount)}</strong> rows loaded · <strong>{formatNumber(dialog.skipped.length)}</strong> rows skipped
          </p>
          {dialog.skipped.length > 0 && <SkippedList rows={dialog.skipped} />}
          <div className="actions">
            <button className="primary" autoFocus onClick={close}>
              OK
            </button>
          </div>
        </Modal>
      )
  }
}

function Modal({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        onCancel()
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  )
}

function SkippedList({ rows }: { rows: SkippedRow[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  const list = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => 26, overscan: 8 })
  return (
    <div className="skipped" ref={scroller}>
      <div style={{ height: list.getTotalSize(), position: 'relative' }}>
        {list.getVirtualItems().map((item) => (
          <div key={item.key} style={{ transform: `translateY(${item.start}px)` }}>
            <strong>Row {rows[item.index][0]}</strong> {rows[item.index][1]}
          </div>
        ))}
      </div>
    </div>
  )
}
