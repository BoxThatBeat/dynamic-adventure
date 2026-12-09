import { act, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { firestoreMock } from '../test/firestoreMock'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {} }))

const { useAsset, resetAssetCache, openAssetListeners } = await import('./useAsset')
const { MediaScope } = await import('./mediaScope')

function Probe({ id, label }: { id: string | null; label: string }) {
  const view = useAsset(id)
  return (
    <p data-testid={label}>
      {view.status}
      {view.doc?.file ? ` ${view.doc.file.url}` : ''}
    </p>
  )
}
const In = ({ adv = 'adv-1', children }: { adv?: string; children: ReactNode }) => <MediaScope adventureId={adv}>{children}</MediaScope>

describe('useAsset', () => {
  beforeEach(() => {
    resetAssetCache()
    firestoreMock.reset()
  })

  it('shares one Firestore listener between components using the same id', () => {
    const ui = (
      <In>
        <Probe id="aaa" label="one" />
        <Probe id="aaa" label="two" />
        <Probe id="bbb" label="three" />
      </In>
    )
    const { rerender } = render(ui)
    expect(firestoreMock.open('adventures/adv-1/assets/aaa')).toBe(1)
    expect(firestoreMock.open('adventures/adv-1/assets/bbb')).toBe(1)
    expect(screen.getByTestId('one')).toHaveTextContent('loading')
    act(() => firestoreMock.emit('adventures/adv-1/assets/aaa', assetDoc('aaa', { status: 'pending' })))
    expect(screen.getByTestId('one')).toHaveTextContent('pending')
    expect(screen.getByTestId('two')).toHaveTextContent('pending')
    rerender(ui)
    expect(firestoreMock.module.onSnapshot).toHaveBeenCalledTimes(2) // re-renders never re-open
  })

  it('closes the listener once ready (assets are immutable) and serves later mounts from cache', () => {
    const first = render(
      <In>
        <Probe id="aaa" label="one" />
      </In>,
    )
    act(() => firestoreMock.emit('adventures/adv-1/assets/aaa', assetDoc('aaa')))
    expect(screen.getByTestId('one')).toHaveTextContent('ready https://img.test/aaa.webp')
    expect(openAssetListeners()).toBe(0)
    first.unmount()
    render(
      <In>
        <Probe id="aaa" label="again" />
      </In>,
    )
    expect(screen.getByTestId('again')).toHaveTextContent('ready')
    expect(firestoreMock.module.onSnapshot).toHaveBeenCalledTimes(1)
  })

  it('stops listening to unfinished assets when the last user unmounts; null id = none', () => {
    const view = render(
      <In>
        <Probe id="ccc" label="one" />
        <Probe id={null} label="none" />
      </In>,
    )
    expect(screen.getByTestId('none')).toHaveTextContent('none')
    expect(openAssetListeners()).toBe(1)
    view.unmount()
    expect(openAssetListeners()).toBe(0)
    expect(firestoreMock.listeners).toHaveLength(0)
  })

  it('M17: the same id in two adventures is two pictures; outside a scope nothing is read', () => {
    render(
      <>
        <In adv="adv-1">
          <Probe id="aaa" label="mine" />
        </In>
        <In adv="adv-2">
          <Probe id="aaa" label="theirs" />
        </In>
        <Probe id="aaa" label="unscoped" />
      </>,
    )
    expect(firestoreMock.open('assets/aaa')).toBe(2) // the two adventures' own docs; no global read
    expect(firestoreMock.listeners.some((l) => l.path === 'assets/aaa')).toBe(false)
    act(() => firestoreMock.emit('adventures/adv-1/assets/aaa', assetDoc('aaa')))
    expect(screen.getByTestId('mine')).toHaveTextContent('ready')
    expect(screen.getByTestId('theirs')).toHaveTextContent('loading')
    expect(screen.getByTestId('unscoped')).toHaveTextContent('none')
  })

  it('M17: with no doc in the adventure the global one is asked for; with neither the picture is missing', () => {
    render(
      <In>
        <Probe id="old" label="one" />
      </In>,
    )
    act(() => firestoreMock.emit('adventures/adv-1/assets/old', null))
    expect(firestoreMock.listeners.map((l) => l.path).sort()).toEqual(['adventures/adv-1/assets/old', 'assets/old'])
    expect(screen.getByTestId('one')).toHaveTextContent('loading')
    act(() => firestoreMock.listeners.find((l) => l.path === 'assets/old')!.next({ exists: () => false, data: () => null }))
    expect(screen.getByTestId('one')).toHaveTextContent('missing')
  })

  it('M17: an old save\'s global picture is shown; a copy made in the adventure later wins', () => {
    render(
      <In>
        <Probe id="old" label="one" />
      </In>,
    )
    const own = firestoreMock.listeners.find((l) => l.path === 'adventures/adv-1/assets/old')!
    act(() => own.next({ exists: () => false, data: () => null }))
    const legacy = firestoreMock.listeners.find((l) => l.path === 'assets/old')!
    act(() => legacy.next({ exists: () => true, data: () => assetDoc('old', { status: 'failed' }) }))
    expect(screen.getByTestId('one')).toHaveTextContent('failed')
    act(() => own.next({ exists: () => true, data: () => assetDoc('old', { status: 'pending' }) }))
    expect(screen.getByTestId('one')).toHaveTextContent('pending')
    expect(firestoreMock.listeners.map((l) => l.path)).toEqual(['adventures/adv-1/assets/old']) // the global listener closed
    act(() => own.next({ exists: () => true, data: () => assetDoc('old') }))
    expect(screen.getByTestId('one')).toHaveTextContent('ready https://img.test/old.webp')
    expect(firestoreMock.listeners).toHaveLength(0)
  })
})
